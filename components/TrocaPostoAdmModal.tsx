import React, { useState, useMemo } from 'react';
import { X, ArrowLeftRight, CalendarRange, Info, CheckCircle, AlertTriangle } from 'lucide-react';
import { Employee, WorkStation, EmployeeRecord } from '../types';
import { getTodayLocal } from '../utils/dateUtils';
import { validateTrocaAdmLogic } from '../utils/validationUtils';
import { useToast } from './ToastProvider';
import { getPhtVigente, getPhttVigente } from '../utils/scheduleUtils';

interface TrocaPostoAdmModalProps {
    employee: Employee;
    adminStations: WorkStation[];
    sectorId: string;
    /** Pré-preenche a data de início (ex: clique no grid) */
    initialDate?: string;
    /** Se fornecido, entra em modo de edição */
    editingRecord?: EmployeeRecord;
    onClose: () => void;
    /** Chamado com o funcionário atualizado (records adicionado/editado) */
    onSave: (updatedEmployee: Employee) => void;
}

/**
 * Resolve o posto ADM base do funcionário em uma data, ignorando registros TROCA_ADM.
 * Prioridade: PHTT > PHT.
 */
function resolveBaseAdmStation(
    records: EmployeeRecord[],
    dateStr: string,
    adminStations: WorkStation[]
): string | null {
    const activeRecord = findBaseAdmRecord(records, dateStr);
    if (!activeRecord?.details) return null;

    try {
        const d = JSON.parse(activeRecord.details);
        if (!d.admStationId) return null;
        if (d.admStationId === 'ADM_TRAINING') return 'ADM_TRAINING';
        if (d.admStationId === 'EXTRA') return 'EXTRA';
        const station = adminStations.find(s => s.id === d.admStationId || s.name === d.admStationId);
        return station?.name || d.admStationId;
    } catch {
        return null;
    }
}

/** Retorna o registro PHT/PHTT ADM base ativo numa data. */
function findBaseAdmRecord(records: EmployeeRecord[], dateStr: string): EmployeeRecord | null {
    // Só os registros ADM entram, e entre eles vale a precedência da escala
    // (getPhttVigente / getPhtVigente) — não o primeiro do array.
    const adm = records.filter(r => r.value === 'ADM');
    return getPhttVigente(adm, dateStr) ?? getPhtVigente(adm, dateStr) ?? null;
}

function fmt(dateStr: string): string {
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y}`;
}

const TrocaPostoAdmModal: React.FC<TrocaPostoAdmModalProps> = ({
    employee,
    adminStations,
    sectorId,
    initialDate,
    editingRecord,
    onClose,
    onSave,
}) => {
    const today = getTodayLocal();
    const toast = useToast();

    const defaultStartDate = editingRecord?.startDate || initialDate || today;
    const defaultEndDate = editingRecord?.endDate || '';
    const defaultStation = editingRecord?.details
        ? (() => {
              try {
                  return JSON.parse(editingRecord.details).admStationId || '';
              } catch {
                  return '';
              }
          })()
        : '';

    const [targetStationId, setTargetStationId] = useState<string>(defaultStation);
    const [startDate, setStartDate] = useState<string>(defaultStartDate);
    const [endDate, setEndDate] = useState<string>(defaultEndDate);
    const [comment, setComment] = useState<string>(editingRecord?.comment || '');
    const [saving, setSaving] = useState(false);

    const currentPostoName = useMemo(
        () => resolveBaseAdmStation(employee.history.records, startDate, adminStations),
        [employee.history.records, startDate, adminStations]
    );

    /** Registro ADM base — define o limite máximo do rodízio */
    const baseAdmRecord = useMemo(
        () => findBaseAdmRecord(employee.history.records, startDate),
        [employee.history.records, startDate]
    );
    const baseAdmEndDate = baseAdmRecord?.endDate || null;
    const baseAdmType = baseAdmRecord?.type || null;

    /** Rodízio sem data fim quando a base tem data fim — impedir confirm */
    const endDateRequired = !endDate && !!baseAdmEndDate;

    const handleSave = async () => {
        if (!targetStationId) {
            toast.error('Selecione o posto de destino.');
            return;
        }
        if (!startDate) {
            toast.error('Informe a data de início.');
            return;
        }
        if (endDate && endDate < startDate) {
            toast.error('A data de fim não pode ser anterior à data de início.');
            return;
        }

        const validation = validateTrocaAdmLogic(
            employee.history.records,
            startDate,
            endDate || undefined,
            editingRecord?.id
        );

        if (!validation.isValid) {
            toast.error(validation.message || 'Erro de validação.');
            return;
        }

        setSaving(true);

        const detailsObj = { admStationId: targetStationId };
        const details = JSON.stringify(detailsObj);
        const trimmedComment = comment.trim() || undefined;

        let updatedRecords: EmployeeRecord[];
        if (editingRecord) {
            updatedRecords = employee.history.records.map(r =>
                r.id === editingRecord.id
                    ? { ...r, startDate, endDate: endDate || undefined, details, comment: trimmedComment }
                    : r
            );
        } else {
            const newRecord: EmployeeRecord = {
                id: crypto.randomUUID(),
                sectorId,
                type: 'TROCA_ADM',
                startDate,
                endDate: endDate || undefined,
                value: 'ADM',
                details,
                comment: trimmedComment,
                createdAt: new Date().toISOString(),
            };
            updatedRecords = [...employee.history.records, newRecord];
        }

        const updatedEmployee: Employee = {
            ...employee,
            history: { ...employee.history, records: updatedRecords },
        };

        onSave(updatedEmployee);
        setSaving(false);
        editingRecord ? toast.success('Rodízio atualizado!') : toast.success('Rodízio de posto registrado!');
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-md border border-slate-200 overflow-hidden">
                {/* Header */}
                <div className="bg-orange-50 border-b border-orange-200 px-5 py-4 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <div className="bg-orange-100 p-2 rounded-lg">
                            <ArrowLeftRight size={18} className="text-orange-600" />
                        </div>
                        <div>
                            <h2 className="text-sm font-black text-orange-900 uppercase tracking-tight">
                                Rodízio Temporário de Posto ADM
                            </h2>
                            <p className="text-xs text-orange-700 font-medium">{employee.shortName}</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700 rounded">
                        <X size={18} />
                    </button>
                </div>

                {/* Body */}
                <div className="p-5 flex flex-col gap-4">
                    {/* Posto atual (informativo) */}
                    {currentPostoName && (
                        <div className="flex items-center gap-2 p-3 bg-slate-50 rounded-lg border border-slate-200 text-sm">
                            <Info size={14} className="text-slate-400 shrink-0" />
                            <span className="text-slate-500">Posto atual:</span>
                            <span className="font-bold text-slate-700">{currentPostoName}</span>
                            {baseAdmType && (
                                <span className="ml-auto text-[10px] bg-slate-200 text-slate-500 px-1.5 py-0.5 rounded font-mono">
                                    {baseAdmType}
                                </span>
                            )}
                        </div>
                    )}

                    {/* Aviso: registro ADM base com data fim */}
                    {baseAdmEndDate && (
                        <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                            <AlertTriangle size={13} className="shrink-0 mt-0.5 text-amber-500" />
                            <span>
                                O registro {baseAdmType} ADM termina em{' '}
                                <strong>{fmt(baseAdmEndDate)}</strong>.
                                O rodízio <strong>não pode ultrapassar</strong> essa data.
                            </span>
                        </div>
                    )}

                    {/* Posto de destino */}
                    <div>
                        <label className="block text-xs font-bold uppercase text-slate-600 mb-1.5">
                            Posto de Destino <span className="text-red-500">*</span>
                        </label>
                        <select
                            value={targetStationId}
                            onChange={(e) => setTargetStationId(e.target.value)}
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-700 focus:ring-2 focus:ring-orange-400 focus:border-orange-400 bg-white"
                        >
                            <option value="">Selecione o posto...</option>
                            {adminStations.map(s => (
                                <option
                                    key={s.id}
                                    value={s.name}
                                    disabled={s.name === currentPostoName}
                                >
                                    {s.name}{s.name === currentPostoName ? ' (atual)' : ''}
                                </option>
                            ))}
                            <option
                                value="ADM_TRAINING"
                                disabled={currentPostoName === 'ADM_TRAINING'}
                            >
                                TREINAMENTO ADM{currentPostoName === 'ADM_TRAINING' ? ' (atual)' : ''}
                            </option>
                            <option
                                value="EXTRA"
                                disabled={currentPostoName === 'EXTRA'}
                            >
                                EXTRA{currentPostoName === 'EXTRA' ? ' (atual)' : ''}
                            </option>
                        </select>
                    </div>

                    {/* Comentário */}
                    <div>
                        <label className="block text-xs font-bold uppercase text-slate-600 mb-1.5">Comentário</label>
                        <input
                            type="text"
                            maxLength={200}
                            value={comment}
                            onChange={(e) => setComment(e.target.value)}
                            placeholder="Observação opcional..."
                            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-700 focus:ring-2 focus:ring-orange-400 focus:border-orange-400"
                        />
                    </div>

                    {/* Datas */}
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs font-bold uppercase text-slate-600 mb-1.5 flex items-center gap-1">
                                <CalendarRange size={12} /> Data Início <span className="text-red-500">*</span>
                            </label>
                            <input
                                type="date"
                                value={startDate}
                                onChange={(e) => setStartDate(e.target.value)}
                                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-700 focus:ring-2 focus:ring-orange-400 focus:border-orange-400"
                            />
                        </div>
                        <div>
                            <label className="block text-xs font-bold uppercase text-slate-600 mb-1.5 flex items-center gap-1">
                                <CalendarRange size={12} /> Data Fim
                                {baseAdmEndDate
                                    ? <span className="ml-1 text-[10px] font-bold text-amber-600 normal-case">(máx: {fmt(baseAdmEndDate)})</span>
                                    : <span className="ml-1 text-[10px] font-normal text-slate-400 normal-case">(opcional)</span>
                                }
                            </label>
                            <input
                                type="date"
                                value={endDate}
                                min={startDate}
                                max={baseAdmEndDate || undefined}
                                onChange={(e) => setEndDate(e.target.value)}
                                className={`w-full border rounded-lg px-3 py-2 text-sm text-slate-700 focus:ring-2 focus:border-orange-400 ${
                                    endDateRequired
                                        ? 'border-red-300 focus:ring-red-300'
                                        : baseAdmEndDate
                                        ? 'border-amber-300 focus:ring-amber-400'
                                        : 'border-slate-300 focus:ring-orange-400'
                                }`}
                            />
                        </div>
                    </div>

                    {/* Aviso condicional */}
                    {endDateRequired && (
                        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex items-start gap-2">
                            <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                            O rodízio não pode ficar em aberto pois o registro {baseAdmType} ADM termina em{' '}
                            <strong>{fmt(baseAdmEndDate!)}</strong>. Informe uma data de fim.
                        </p>
                    )}
                    {!endDate && !baseAdmEndDate && (
                        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-start gap-2">
                            <Info size={13} className="shrink-0 mt-0.5" />
                            Sem data fim, o rodízio ficará ativo até ser encerrado manualmente.
                        </p>
                    )}
                </div>

                {/* Footer */}
                <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
                    <button
                        onClick={onClose}
                        className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-200 rounded-lg transition-colors font-medium"
                    >
                        Cancelar
                    </button>
                    <button
                        onClick={handleSave}
                        disabled={saving || endDateRequired}
                        className="px-5 py-2 bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold rounded-lg transition-colors flex items-center gap-2 shadow disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                        <CheckCircle size={15} />
                        {editingRecord ? 'Atualizar Rodízio' : 'Confirmar Rodízio'}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default TrocaPostoAdmModal;
