import React, { useState, useMemo } from 'react';
import { Plus, Edit2, Trash2, Users, Box, Search, ChevronRight, ChevronLeft, X, MapPin, BellRing } from 'lucide-react';
import { ChecklistRoute, ChecklistAsset, ChecklistTemplate, ShiftConfig, ShiftCycle, ShiftGroupConfig, Group, WorkStationWithConfig } from '../types';
import { useChecklistRoutes } from '../hooks/useChecklistRoutes';
import { useShiftCycles } from '../hooks/useShiftCycles';
import { useWorkStations } from '../hooks/useWorkStations';
import { getCurrentShiftCycle } from '../utils/shiftConfigUtils';
import { WEEKDAY_LABELS, describeRouteSchedule, getNextRouteAlertOccurrences } from '../utils/routeAlertUtils';
import { formatDate } from '../utils/dateUtils';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

const GROUPS: Group[] = ['G1', 'G2', 'G3', 'G4', 'G5', 'ADM'];

const GROUP_COLORS: Record<Group, string> = {
  G1: 'bg-blue-100 text-blue-700',
  G2: 'bg-green-100 text-green-700',
  G3: 'bg-amber-100 text-amber-700',
  G4: 'bg-purple-100 text-purple-700',
  G5: 'bg-rose-100 text-rose-700',
  ADM: 'bg-slate-100 text-slate-700',
};

// ---------------------------------------------------------------------------
// Sub-component: Modal de criação/edição de rota
// ---------------------------------------------------------------------------

interface RouteModalProps {
  initial?: ChecklistRoute;
  sectorId: string;
  templates: ChecklistTemplate[];
  shiftGroups: ShiftGroupConfig[];
  workStations: WorkStationWithConfig[];
  shifts: ShiftConfig[];
  shiftCycles: ShiftCycle[];
  onSave: (payload: Omit<ChecklistRoute, 'id' | 'createdAt'>) => Promise<void>;
  onClose: () => void;
  isSaving: boolean;
}

/**
 * Cor do grupo, como classe Tailwind (`bg-blue-300`, etc — ver ShiftCycleManager.tsx,
 * DEFAULT_COLORS). NÃO é um hex: usar como `style={{ backgroundColor: ... }}` é CSS
 * inválido e o navegador ignora em silêncio, sem erro — foi assim que o destaque do
 * grupo selecionado ficava invisível. Sempre aplicar via className.
 */
function getGroupColorClass(group: Group, shiftGroups: ShiftGroupConfig[]): string {
  return shiftGroups.find(g => g.code === group)?.color || 'bg-slate-400';
}

function RouteModal({ initial, sectorId, templates, shiftGroups, workStations, shifts, shiftCycles, onSave, onClose, isSaving }: RouteModalProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [group, setGroup] = useState<Group>(initial?.group ?? 'G1');
  const [checklistId, setChecklistId] = useState(initial?.checklistId ?? (templates[0]?.id ?? ''));
  const [workstationId, setWorkstationId] = useState(initial?.workstationId ?? '');
  const [notifyEnabled, setNotifyEnabled] = useState(initial?.notifyEnabled ?? false);
  const [notifyDays, setNotifyDays] = useState<number[]>(initial?.notifyDaysOfWeek ?? []);
  const [notifyShifts, setNotifyShifts] = useState<string[]>(initial?.notifyShiftIds ?? []);

  const groupColorClass = getGroupColorClass(group, shiftGroups);

  const toggleDay = (day: number) =>
    setNotifyDays(prev => (prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day].sort((a, b) => a - b)));

  const toggleShift = (shiftName: string) =>
    setNotifyShifts(prev => (prev.includes(shiftName) ? prev.filter(sn => sn !== shiftName) : [...prev, shiftName]));

  // Alerta ligado sem dia ou sem turno nunca dispararia — barrar aqui evita uma
  // configuração que parece salva e não faz nada.
  const scheduleIncomplete = notifyEnabled && (!notifyDays.length || !notifyShifts.length);

  // Prévia das datas reais: o dia agendado só vale quando o grupo DESTA rota é o
  // escalado no turno, e o ciclo não fecha em semanas — sem a prévia não dá para
  // saber se a combinação acontece toda semana, uma vez por mês, ou nunca.
  const nextOccurrences = useMemo(
    () =>
      notifyEnabled
        ? getNextRouteAlertOccurrences(
            { group, notifyDaysOfWeek: notifyDays, notifyShiftIds: notifyShifts },
            shiftCycles
          )
        : [],
    [notifyEnabled, group, notifyDays, notifyShifts, shiftCycles]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !checklistId || scheduleIncomplete) return;
    await onSave({
      sectorId,
      checklistId,
      name: name.trim(),
      description: description.trim() || undefined,
      group,
      // String vazia, não `undefined`: o hook de update só grava campo presente,
      // e `undefined` deixaria de limpar o posto de uma rota que já tinha um.
      workstationId,
      notifyEnabled,
      notifyDaysOfWeek: notifyEnabled ? notifyDays : [],
      notifyShiftIds: notifyEnabled ? notifyShifts : [],
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 h-viewport z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-5 border-b border-slate-100 flex-shrink-0">
          <h2 className="font-bold text-slate-800 text-lg">
            {initial ? 'Editar Rota' : 'Nova Rota de Inspeção'}
          </h2>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {/* Modelo de Checklist */}
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Modelo de Checklist *</label>
            {templates.length === 0 ? (
              <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Nenhum modelo de checklist cadastrado. Crie um modelo antes de criar rotas.
              </p>
            ) : (
              <select
                value={checklistId}
                onChange={e => setChecklistId(e.target.value)}
                required
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              >
                <option value="">Selecione um modelo...</option>
                {templates.map(t => (
                  <option key={t.id} value={t.id}>{t.tipo} — {t.descricao}</option>
                ))}
              </select>
            )}
          </div>

          {/* Nome */}
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Nome da Rota *</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ex: Rota Norte, Rota Compressores..."
              maxLength={60}
              required
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Descrição */}
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Descrição</label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Descreva o escopo desta rota..."
              maxLength={200}
              rows={2}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Grupo responsável */}
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Grupo Responsável *</label>
            <div className="flex gap-2 flex-wrap">
              {GROUPS.map(g => {
                const gColorClass = getGroupColorClass(g, shiftGroups);
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroup(g)}
                    className={`px-3 py-1.5 rounded-lg text-sm font-semibold border-2 transition-all ${
                      group === g
                        ? `${gColorClass} border-transparent text-slate-900 shadow-sm`
                        : 'border-slate-200 text-slate-500 hover:border-slate-300'
                    }`}
                  >
                    {g}
                  </button>
                );
              })}
            </div>
            {/* Prévia da cor do grupo */}
            <div className="flex items-center gap-2 mt-2">
              <div className={`w-4 h-4 rounded-full ${groupColorClass}`} />
              <span className="text-xs text-slate-400">Cor automática do grupo selecionado</span>
            </div>
          </div>

          {/* Posto de trabalho */}
          <div>
            <label className="block text-xs font-semibold text-slate-500 mb-1.5">Posto de Trabalho</label>
            <select
              value={workstationId}
              onChange={e => setWorkstationId(e.target.value)}
              className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
            >
              <option value="">Sem posto (setor inteiro)</option>
              {workStations.map(ws => (
                <option key={ws.id} value={ws.id}>{ws.name}</option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400 mt-1">
              Quem estiver alocado neste posto no dia e turno agendados recebe o alerta.
              Sem posto, o alerta vale para quem estiver trabalhando no setor.
            </p>
          </div>

          {/* Agendamento do alerta */}
          <div className="border border-slate-200 rounded-xl p-3.5 space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyEnabled}
                onChange={e => setNotifyEnabled(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-blue-600"
              />
              <span>
                <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                  <BellRing size={14} className="text-blue-500" />
                  Alertar o grupo nesta rota
                </span>
                <span className="block text-[11px] text-slate-400 mt-0.5">
                  Popup no app e push no início do turno, com o número de ativos pendentes.
                  Só é avisado quem estiver escalado quando o grupo <strong>{group}</strong> estiver
                  no turno. Sem ativo pendente, ninguém é notificado.
                </span>
              </span>
            </label>

            {notifyEnabled && (
              <>
                <div>
                  <p className="text-xs font-semibold text-slate-500 mb-1.5">Dias da semana *</p>
                  <div className="flex gap-1.5 flex-wrap">
                    {WEEKDAY_LABELS.map((label, day) => (
                      <button
                        key={day}
                        type="button"
                        onClick={() => toggleDay(day)}
                        aria-pressed={notifyDays.includes(day)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border-2 transition-all ${
                          notifyDays.includes(day)
                            ? 'border-blue-500 bg-blue-50 text-blue-700'
                            : 'border-slate-200 text-slate-500 hover:border-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-xs font-semibold text-slate-500 mb-1.5">Turnos *</p>
                  {shifts.length === 0 ? (
                    <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Nenhum turno configurado no ciclo vigente do setor.
                    </p>
                  ) : (
                    <div className="flex gap-1.5 flex-wrap">
                      {shifts.map(sh => (
                        <button
                          key={sh.id || sh.name}
                          type="button"
                          onClick={() => toggleShift(sh.name)}
                          aria-pressed={notifyShifts.includes(sh.name)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border-2 transition-all ${
                            notifyShifts.includes(sh.name)
                              ? 'border-blue-500 bg-blue-50 text-blue-700'
                              : 'border-slate-200 text-slate-500 hover:border-slate-300'
                          }`}
                        >
                          {sh.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {scheduleIncomplete && (
                  <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Escolha pelo menos um dia e um turno — sem isso o alerta nunca dispara.
                  </p>
                )}

                {group === 'ADM' && (
                  <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    O ADM não entra na matriz de turnos, então o alerta agendado nunca vai
                    encontrar um turno do grupo ADM. Escolha um grupo de turno (G1–G5) para
                    esta rota alertar.
                  </p>
                )}

                {/* Prévia: quando isto vai realmente tocar */}
                {!scheduleIncomplete && group !== 'ADM' && (
                  nextOccurrences.length > 0 ? (
                    <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                      <p className="font-semibold text-slate-600">Próximos alertas do {group}</p>
                      <p className="text-slate-500 mt-0.5">
                        {nextOccurrences
                          .map(o => `${WEEKDAY_LABELS[new Date(`${o.date}T12:00:00`).getDay()]} ${formatDate(o.date)} · ${o.shiftName}`)
                          .join(' · ')}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Nos próximos 6 meses o grupo {group} não pega nenhum dos dias e turnos
                      escolhidos. Reveja a combinação — do jeito que está, o alerta não dispara.
                    </p>
                  )
                )}
              </>
            )}
          </div>

          {/* Ações */}
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSaving || !name.trim() || !checklistId || scheduleIncomplete}
              className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold disabled:opacity-50 hover:bg-blue-700 transition-colors"
            >
              {isSaving ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// AssetRow — definido FORA de AssetAssignPanel para evitar remount e perda de scroll
// ---------------------------------------------------------------------------

interface AssetRowProps {
  asset: ChecklistAsset;
  selected: boolean;
  idx: number;
  onToggle: (id: string, idx: number, shiftKey: boolean) => void;
}

function AssetRow({ asset, selected, idx, onToggle }: AssetRowProps) {
  return (
    <div
      role="checkbox"
      aria-checked={selected}
      tabIndex={0}
      onClick={(e) => onToggle(asset.id, idx, e.shiftKey)}
      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') onToggle(asset.id, idx, false); }}
      className={`flex items-center gap-2 px-3 py-2.5 rounded-lg cursor-pointer transition-colors select-none ${
        selected ? 'bg-blue-50' : 'hover:bg-slate-50'
      }`}
    >
      <input
        type="checkbox"
        checked={selected}
        onChange={() => {}}
        tabIndex={-1}
        className="accent-blue-600 pointer-events-none"
      />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold text-slate-700 truncate">{asset.tag}</p>
        {asset.descricao && <p className="text-[10px] text-slate-400 truncate">{asset.descricao}</p>}
        {asset.localizacao && <p className="text-[10px] text-slate-400 truncate">{asset.localizacao}</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-component: Painel de atribuição de ativos
// ---------------------------------------------------------------------------

interface AssetAssignPanelProps {
  route: ChecklistRoute;
  allAssets: ChecklistAsset[];
  shiftGroups: ShiftGroupConfig[];
  onAssign: (assetIds: string[], routeId: string | null) => Promise<void>;
  onClose: () => void;
  isAssigning: boolean;
}

function AssetAssignPanel({ route, allAssets, shiftGroups, onAssign, onClose, isAssigning }: AssetAssignPanelProps) {
  const [searchIn, setSearchIn] = useState('');
  const [searchOut, setSearchOut] = useState('');
  const [selectedIn, setSelectedIn] = useState<Set<string>>(new Set());
  const [selectedOut, setSelectedOut] = useState<Set<string>>(new Set());
  const lastIdxOut = React.useRef<number>(-1);
  const lastIdxIn = React.useRef<number>(-1);

  // Ativos do mesmo checklist que a rota
  const templateAssets = useMemo(
    () => allAssets.filter(a => a.checklistId === route.checklistId),
    [allAssets, route.checklistId]
  );
  const assetsInRoute = useMemo(
    () => templateAssets.filter(a => a.routeId === route.id),
    [templateAssets, route.id]
  );
  const assetsAvailable = useMemo(
    () => templateAssets.filter(a => !a.routeId),
    [templateAssets]
  );

  const filteredIn = useMemo(
    () => assetsInRoute.filter(a =>
      (a.tag + a.descricao + a.localizacao).toLowerCase().includes(searchIn.toLowerCase())
    ),
    [assetsInRoute, searchIn]
  );
  const filteredOut = useMemo(
    () => assetsAvailable.filter(a =>
      (a.tag + (a.descricao ?? '') + (a.localizacao ?? '')).toLowerCase().includes(searchOut.toLowerCase())
    ),
    [assetsAvailable, searchOut]
  );

  const toggleOut = (id: string, idx: number, shiftKey: boolean) => {
    setSelectedOut(prev => {
      const n = new Set(prev);
      if (shiftKey && lastIdxOut.current >= 0) {
        const [lo, hi] = [Math.min(lastIdxOut.current, idx), Math.max(lastIdxOut.current, idx)];
        const target = !prev.has(id);
        filteredOut.slice(lo, hi + 1).forEach(a => target ? n.add(a.id) : n.delete(a.id));
      } else {
        n.has(id) ? n.delete(id) : n.add(id);
      }
      lastIdxOut.current = idx;
      return n;
    });
  };
  const toggleIn = (id: string, idx: number, shiftKey: boolean) => {
    setSelectedIn(prev => {
      const n = new Set(prev);
      if (shiftKey && lastIdxIn.current >= 0) {
        const [lo, hi] = [Math.min(lastIdxIn.current, idx), Math.max(lastIdxIn.current, idx)];
        const target = !prev.has(id);
        filteredIn.slice(lo, hi + 1).forEach(a => target ? n.add(a.id) : n.delete(a.id));
      } else {
        n.has(id) ? n.delete(id) : n.add(id);
      }
      lastIdxIn.current = idx;
      return n;
    });
  };

  const toggleAllOut = () => {
    const allSel = filteredOut.every(a => selectedOut.has(a.id));
    setSelectedOut(prev => {
      const n = new Set(prev);
      filteredOut.forEach(a => allSel ? n.delete(a.id) : n.add(a.id));
      return n;
    });
  };
  const toggleAllIn = () => {
    const allSel = filteredIn.every(a => selectedIn.has(a.id));
    setSelectedIn(prev => {
      const n = new Set(prev);
      filteredIn.forEach(a => allSel ? n.delete(a.id) : n.add(a.id));
      return n;
    });
  };

  const selectedOutLocations = useMemo(() => {
    const locs = new Set<string>();
    assetsAvailable.forEach(a => { if (selectedOut.has(a.id) && a.localizacao) locs.add(a.localizacao); });
    return Array.from(locs).sort();
  }, [assetsAvailable, selectedOut]);

  const selectedInLocations = useMemo(() => {
    const locs = new Set<string>();
    assetsInRoute.forEach(a => { if (selectedIn.has(a.id) && a.localizacao) locs.add(a.localizacao); });
    return Array.from(locs).sort();
  }, [assetsInRoute, selectedIn]);

  const moveToRoute = async () => {
    if (!selectedOut.size) return;
    await onAssign(Array.from(selectedOut), route.id);
    setSelectedOut(new Set());
  };

  const removeFromRoute = async () => {
    if (!selectedIn.size) return;
    await onAssign(Array.from(selectedIn), null);
    setSelectedIn(new Set());
  };

  return (
    <div className="fixed inset-0 h-viewport z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className={`w-3 h-3 rounded-full ${getGroupColorClass(route.group, shiftGroups)}`} />
            <h2 className="font-bold text-slate-800">Ativos da Rota: {route.name}</h2>
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${GROUP_COLORS[route.group]}`}>
              {route.group}
            </span>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>

        {/* Painéis */}
        <div className="flex flex-1 overflow-hidden gap-0 divide-x divide-slate-100">
          {/* Disponíveis */}
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="p-3 border-b border-slate-100">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-slate-500">
                  DISPONÍVEIS ({assetsAvailable.length})
                </p>
                {filteredOut.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleAllOut}
                    className="text-[10px] font-semibold text-blue-600 hover:underline"
                  >
                    {filteredOut.every(a => selectedOut.has(a.id)) ? 'Desmarcar todos' : 'Selecionar todos'}
                  </button>
                )}
              </div>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchOut}
                  onChange={e => setSearchOut(e.target.value)}
                  placeholder="Buscar ativos..."
                  className="w-full pl-7 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              {selectedOutLocations.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {selectedOutLocations.map(loc => (
                    <span key={loc} className="text-[10px] bg-blue-50 text-blue-600 border border-blue-100 px-1.5 py-0.5 rounded-full whitespace-nowrap">
                      {loc}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              {filteredOut.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">Nenhum ativo disponível</p>
              ) : (
                filteredOut.map((a, i) => (
                  <AssetRow
                    key={a.id}
                    asset={a}
                    idx={i}
                    selected={selectedOut.has(a.id)}
                    onToggle={toggleOut}
                  />
                ))
              )}
            </div>
          </div>

          {/* Botões centrais */}
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-6">
            <button
              onClick={moveToRoute}
              disabled={!selectedOut.size || isAssigning}
              className="flex items-center gap-1 px-3 py-2 bg-blue-600 text-white rounded-lg text-xs font-semibold disabled:opacity-40 hover:bg-blue-700 transition-colors"
            >
              Incluir
              <ChevronRight size={14} />
            </button>
            <button
              onClick={removeFromRoute}
              disabled={!selectedIn.size || isAssigning}
              className="flex items-center gap-1 px-3 py-2 bg-slate-200 text-slate-600 rounded-lg text-xs font-semibold disabled:opacity-40 hover:bg-slate-300 transition-colors"
            >
              <ChevronLeft size={14} />
              Remover
            </button>
          </div>

          {/* Na rota */}
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="p-3 border-b border-slate-100">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-slate-500">
                  NA ROTA ({assetsInRoute.length})
                </p>
                {filteredIn.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleAllIn}
                    className="text-[10px] font-semibold text-blue-600 hover:underline"
                  >
                    {filteredIn.every(a => selectedIn.has(a.id)) ? 'Desmarcar todos' : 'Selecionar todos'}
                  </button>
                )}
              </div>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchIn}
                  onChange={e => setSearchIn(e.target.value)}
                  placeholder="Buscar ativos..."
                  className="w-full pl-7 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              {selectedInLocations.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {selectedInLocations.map(loc => (
                    <span key={loc} className="text-[10px] bg-blue-50 text-blue-600 border border-blue-100 px-1.5 py-0.5 rounded-full whitespace-nowrap">
                      {loc}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              {filteredIn.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">Nenhum ativo nesta rota</p>
              ) : (
                filteredIn.map((a, i) => (
                  <AssetRow
                    key={a.id}
                    asset={a}
                    idx={i}
                    selected={selectedIn.has(a.id)}
                    onToggle={toggleIn}
                  />
                ))
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-100 text-slate-600 text-sm font-semibold hover:bg-slate-200"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Componente principal
// ---------------------------------------------------------------------------

interface RouteManagementTabProps {
  sectorId: string;
  assets: ChecklistAsset[];
  templates: ChecklistTemplate[];
}

export function RouteManagementTab({ sectorId, assets, templates }: RouteManagementTabProps) {
  const toast = useToast();
  const confirm = useConfirm();

  const { data: shiftCycles = [] } = useShiftCycles(sectorId);
  // Ciclo VIGENTE para grupos e turnos — `shiftCycles[0]` era a ordem crua da
  // API, não necessariamente a versão de hoje; num setor com histórico de
  // ciclos, isso podia pegar grupos/cores de uma versão antiga.
  const currentCycle = getCurrentShiftCycle(shiftCycles);
  const shiftGroups: ShiftGroupConfig[] = currentCycle?.groups ?? [];
  const shifts: ShiftConfig[] = currentCycle?.shiftsConfig ?? [];

  const { data: stationsData } = useWorkStations(sectorId);
  const workStations = useMemo(
    () => [...(stationsData?.shift || []), ...(stationsData?.admin || [])],
    [stationsData]
  );
  const stationNameById = useMemo(
    () => new Map(workStations.map(ws => [ws.id, ws.name])),
    [workStations]
  );

  const {
    routes,
    isLoading,
    saveRoute,
    isSavingRoute,
    updateRoute,
    isUpdatingRoute,
    deleteRoute,
    assignAssets,
    isAssigningAssets,
  } = useChecklistRoutes(sectorId);

  const [showModal, setShowModal] = useState(false);
  const [editingRoute, setEditingRoute] = useState<ChecklistRoute | undefined>();
  const [assigningRoute, setAssigningRoute] = useState<ChecklistRoute | undefined>();

  const assetCountByRoute = useMemo(() => {
    const counts: Record<string, number> = {};
    assets.forEach(a => {
      if (a.routeId) counts[a.routeId] = (counts[a.routeId] ?? 0) + 1;
    });
    return counts;
  }, [assets]);

  const assetsWithoutRoute = assets.filter(a => !a.routeId).length;

  const handleSaveRoute = async (payload: Omit<ChecklistRoute, 'id' | 'createdAt'>) => {
    try {
      if (editingRoute) {
        await updateRoute({ id: editingRoute.id, ...payload });
        toast.success('Rota atualizada com sucesso');
      } else {
        await saveRoute(payload);
        toast.success('Rota criada com sucesso');
      }
      setEditingRoute(undefined);
    } catch {
      toast.error('Erro ao salvar rota');
    }
  };

  const handleDeleteRoute = async (route: ChecklistRoute) => {
    const ok = await confirm({
      title: `Excluir rota "${route.name}"?`,
      message: `Os ${assetCountByRoute[route.id] ?? 0} ativo(s) associados serão desvinculados, mas não excluídos.`,
      isDanger: true,
    });
    if (!ok) return;
    try {
      await deleteRoute(route.id);
      toast.success('Rota excluída');
    } catch {
      toast.error('Erro ao excluir rota');
    }
  };

  const handleAssignAssets = async (assetIds: string[], routeId: string | null) => {
    try {
      await assignAssets({ assetIds, routeId });
    } catch {
      toast.error('Erro ao atribuir ativos');
    }
  };

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h2 className="text-lg font-bold text-slate-800">Rotas de Inspeção</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Organize ativos em rotas e atribua grupos responsáveis
          </p>
        </div>
        <button
          onClick={() => { setEditingRoute(undefined); setShowModal(true); }}
          className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-semibold hover:bg-blue-700 transition-colors"
        >
          <Plus size={16} />
          Nova Rota
        </button>
      </div>

      {/* Aviso de ativos sem rota */}
      {assetsWithoutRoute > 0 && (
        <div className="mb-4 flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
          <Box size={16} className="text-amber-500 flex-shrink-0" />
          <p className="text-sm text-amber-700">
            <span className="font-semibold">{assetsWithoutRoute} ativo(s)</span> ainda não estão em nenhuma rota.
          </p>
        </div>
      )}

      {/* Lista de rotas */}
      {isLoading ? (
        <div className="text-center py-12 text-slate-400 text-sm">Carregando rotas...</div>
      ) : routes.length === 0 ? (
        <div className="text-center py-16">
          <div className="w-14 h-14 bg-slate-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <Users size={24} className="text-slate-400" />
          </div>
          <p className="text-slate-600 font-semibold mb-1">Nenhuma rota criada</p>
          <p className="text-sm text-slate-400">Crie rotas para organizar os ativos por grupo responsável.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {routes.map(route => {
            const count = assetCountByRoute[route.id] ?? 0;
            return (
              <div
                key={route.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex items-center gap-4"
              >
                {/* Cor do grupo */}
                <div
                  className={`w-4 h-10 rounded-full flex-shrink-0 ${getGroupColorClass(route.group, shiftGroups)}`}
                />

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-bold text-slate-800 text-sm">{route.name}</p>
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${GROUP_COLORS[route.group]}`}>
                      {route.group}
                    </span>
                    {(() => {
                      const tpl = templates.find(t => t.id === route.checklistId);
                      return tpl ? (
                        <span className="text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                          {tpl.tipo}
                        </span>
                      ) : null;
                    })()}
                  </div>
                  {route.description && (
                    <p className="text-xs text-slate-400 mt-0.5 truncate">{route.description}</p>
                  )}
                  <div className="flex items-center gap-3 flex-wrap mt-1">
                    <p className="text-xs text-slate-500 flex items-center gap-1">
                      <Box size={11} className="text-slate-400" />
                      {count} ativo{count !== 1 ? 's' : ''}
                    </p>
                    {route.workstationId && (
                      <p className="text-xs text-slate-500 flex items-center gap-1">
                        <MapPin size={11} className="text-slate-400" />
                        {stationNameById.get(route.workstationId) ?? 'Posto removido'}
                      </p>
                    )}
                    {(() => {
                      const schedule = describeRouteSchedule(route);
                      return schedule ? (
                        <p className="text-xs text-blue-600 flex items-center gap-1 font-semibold">
                          <BellRing size={11} />
                          {schedule}
                        </p>
                      ) : null;
                    })()}
                  </div>
                </div>

                {/* Ações */}
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    onClick={() => setAssigningRoute(route)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600 font-semibold hover:bg-slate-50 transition-colors"
                  >
                    <Box size={13} />
                    Ativos
                  </button>
                  <button
                    onClick={() => { setEditingRoute(route); setShowModal(true); }}
                    className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 transition-colors"
                  >
                    <Edit2 size={15} />
                  </button>
                  <button
                    onClick={() => handleDeleteRoute(route)}
                    className="p-2 rounded-lg text-red-400 hover:bg-red-50 transition-colors"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal criar/editar */}
      {showModal && (
        <RouteModal
          initial={editingRoute}
          sectorId={sectorId}
          templates={templates}
          shiftGroups={shiftGroups}
          workStations={workStations}
          shifts={shifts}
          shiftCycles={shiftCycles}
          onSave={handleSaveRoute}
          onClose={() => { setShowModal(false); setEditingRoute(undefined); }}
          isSaving={isSavingRoute || isUpdatingRoute}
        />
      )}

      {/* Painel de atribuição de ativos */}
      {assigningRoute && (
        <AssetAssignPanel
          route={assigningRoute}
          allAssets={assets}
          shiftGroups={shiftGroups}
          onAssign={handleAssignAssets}
          onClose={() => setAssigningRoute(undefined)}
          isAssigning={isAssigningAssets}
        />
      )}
    </div>
  );
}
