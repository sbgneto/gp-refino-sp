
import React, { useState, useEffect } from 'react';
import { StopAllocation, Employee, ShiftConfig, StopShift } from '../types';
import { X, Save, Clock, MapPin, FileText, User } from 'lucide-react';
import { isEmployeeRetiredOnDate } from '../utils/scheduleUtils';
import { getTodayLocal } from '../utils/dateUtils';

interface StopTransportModalProps {
    isOpen: boolean;
    onClose: () => void;
    allocation: StopAllocation;
    employee: Employee;
    shift: ShiftConfig | StopShift;
    onSave: (allocId: string, data: Partial<StopAllocation>) => Promise<void>;
}

const StopTransportModal: React.FC<StopTransportModalProps> = ({
    isOpen, onClose, allocation, employee, shift, onSave
}) => {
    const [pickupOverride, setPickupOverride] = useState(allocation.transport_pickup_override || '');
    const [returnOverride, setReturnOverride] = useState(allocation.transport_return_override || '');
    const [notes, setNotes] = useState(allocation.transport_notes || '');
    const [pickupCancelled, setPickupCancelled] = useState(allocation.transport_pickup_cancelled || false);
    const [returnCancelled, setReturnCancelled] = useState(allocation.transport_return_cancelled || false);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setPickupOverride(allocation.transport_pickup_override || '');
            setReturnOverride(allocation.transport_return_override || '');
            setNotes(allocation.transport_notes || '');
            setPickupCancelled(allocation.transport_pickup_cancelled || false);
            setReturnCancelled(allocation.transport_return_cancelled || false);
        }
    }, [isOpen, allocation]);

    if (!isOpen) return null;

    // Cálculo dos horários sugeridos (Default)
    const shiftStart = shift.startTime; // "HH:MM"
    const suggestedPickup = shiftStart;

    let suggestedReturn = '--:--';
    const duration = (shift as any).durationHours || (shift as any).duration || 0;
    if (duration > 0) {
        const [hours, minutes] = shiftStart.split(':').map(Number);
        const date = new Date();
        date.setHours(hours, minutes, 0, 0);
        date.setMinutes(date.getMinutes() + (duration * 60));
        suggestedReturn = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', hour12: false });
    }

    const handleSave = async () => {
        setIsSaving(true);
        try {
            await onSave(allocation.id, {
                transport_pickup_override: pickupOverride || undefined,
                transport_return_override: returnOverride || undefined,
                transport_notes: notes || undefined,
                transport_pickup_cancelled: pickupCancelled,
                transport_return_cancelled: returnCancelled
            });
            onClose();
        } catch (error) {
            console.error('Error saving transport details:', error);
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="bg-white rounded-lg shadow-2xl w-full max-w-md overflow-hidden flex flex-col">
                <div className="bg-slate-100 p-4 border-b border-slate-200 flex justify-between items-center">
                    <div className="flex items-center gap-2">
                        <div className="p-2 bg-blue-600 rounded-lg">
                            <Clock className="text-white" size={20} />
                        </div>
                        <h3 className="font-bold text-slate-800">Detalhes do Transporte</h3>
                    </div>
                    <button onClick={onClose} className="text-slate-400 hover:text-red-500 transition-colors">
                        <X size={24} />
                    </button>
                </div>

                <div className="p-6 space-y-6">
                    {/* Employee Info */}
                    <div className="flex items-center gap-4 bg-slate-50 p-4 rounded-xl border border-slate-100">
                        <div className="w-14 h-14 rounded-full overflow-hidden border-2 border-white shadow-sm flex-shrink-0">
                            <img 
                                src={employee.photoUrl} 
                                alt={employee.shortName} 
                                className={`w-full h-full object-cover ${isEmployeeRetiredOnDate(employee, getTodayLocal()) ? 'grayscale' : ''}`} 
                            />
                        </div>
                        <div>
                            <div className="font-bold text-slate-800 text-lg flex items-center gap-2">
                                <User size={16} className="text-slate-400" />
                                {employee.shortName}
                            </div>
                            <div className="text-xs text-slate-500 uppercase font-medium">{shift.name} • {allocation.date.split('-').reverse().join('/')}</div>
                        </div>
                    </div>

                    {/* Horários */}
                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-1">
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Embarque (Ajustar)</label>
                            <input
                                type="time"
                                value={pickupOverride || suggestedPickup}
                                onChange={e => setPickupOverride(e.target.value)}
                                className={`w-full p-2 border rounded-lg bg-white text-sm font-bold focus:ring-2 focus:ring-blue-200 outline-none transition-all ${pickupOverride ? 'border-blue-500 text-blue-700' : 'border-slate-200 text-slate-700'}`}
                            />
                            <p className="text-[9px] text-slate-400 flex items-center gap-1">
                                {pickupOverride ? <span className="text-blue-600 font-bold">Manual</span> : <span>Início do turno</span>}
                            </p>
                        </div>
                        <div className="space-y-1">
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Retorno (Ajustar)</label>
                            <input
                                type="time"
                                value={returnOverride || suggestedReturn}
                                onChange={e => setReturnOverride(e.target.value)}
                                className={`w-full p-2 border rounded-lg bg-white text-sm font-bold focus:ring-2 focus:ring-slate-200 outline-none transition-all ${returnOverride ? 'border-amber-500 text-amber-700' : 'border-slate-200 text-slate-700'}`}
                            />
                            <p className="text-[9px] text-slate-400 flex items-center gap-1">
                                {returnOverride ? <span className="text-amber-600 font-bold">Manual</span> : <span>Calculado (Duração: {duration}h)</span>}
                            </p>
                        </div>
                    </div>

                    {/* Observações */}
                    <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                            <FileText size={10} /> Notas / Observações
                        </label>
                        <textarea
                            value={notes}
                            onChange={e => setNotes(e.target.value)}
                            maxLength={200}
                            placeholder="Ex: Pegar na esquina, levar bagagem extra..."
                            rows={2}
                            className="w-full p-3 border border-slate-200 rounded-lg bg-slate-50 text-sm focus:bg-white focus:ring-2 focus:ring-blue-200 outline-none transition-all"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3 pt-2">
                        <label className={`flex items-center gap-3 p-3 border rounded-xl cursor-pointer transition-colors ${pickupCancelled ? 'bg-red-50 border-red-100 hover:bg-red-100' : 'bg-slate-50 border-slate-100 hover:bg-slate-100'}`}>
                            <input
                                type="checkbox"
                                checked={pickupCancelled}
                                onChange={e => setPickupCancelled(e.target.checked)}
                                className="w-5 h-5 text-red-600 rounded border-red-300 focus:ring-red-500"
                            />
                            <div className="flex flex-col">
                                <span className={`text-sm font-bold ${pickupCancelled ? 'text-red-700' : 'text-slate-700'}`}>S/ Vinda</span>
                                <span className="text-[10px] text-slate-500 italic leading-tight">Não precisa de táxi para chegar.</span>
                            </div>
                        </label>

                        <label className={`flex items-center gap-3 p-3 border rounded-xl cursor-pointer transition-colors ${returnCancelled ? 'bg-red-50 border-red-100 hover:bg-red-100' : 'bg-slate-50 border-slate-100 hover:bg-slate-100'}`}>
                            <input
                                type="checkbox"
                                checked={returnCancelled}
                                onChange={e => setReturnCancelled(e.target.checked)}
                                className="w-5 h-5 text-red-600 rounded border-red-300 focus:ring-red-500"
                            />
                            <div className="flex flex-col">
                                <span className={`text-sm font-bold ${returnCancelled ? 'text-red-700' : 'text-slate-700'}`}>S/ Volta</span>
                                <span className="text-[10px] text-slate-500 italic leading-tight">Não precisa de táxi para sair.</span>
                            </div>
                        </label>
                    </div>
                </div>

                <div className="bg-slate-50 p-4 border-t border-slate-200 flex justify-end gap-3">
                    <button
                        onClick={onClose}
                        className="px-4 py-2 text-slate-600 font-bold hover:bg-slate-200 rounded-lg transition-colors text-sm"
                    >
                        Cancelar
                    </button>
                    <button
                        onClick={handleSave}
                        disabled={isSaving}
                        className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold shadow-lg shadow-blue-200 flex items-center gap-2 transition-all disabled:opacity-50 text-sm"
                    >
                        {isSaving ? <span className="animate-spin">...</span> : <Save size={18} />}
                        Salvar Alterações
                    </button>
                </div>
            </div>
        </div>
    );
};

export default StopTransportModal;
