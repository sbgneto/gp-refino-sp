
import React, { useMemo, useState } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import {
    MaintenanceStop, StopAllocation, Employee, ShiftConfig, StopStation, StopShift
} from '../types';
import {
    X, Download, FileText, User, MapPin, Clock, Edit2, AlertTriangle, Car
} from 'lucide-react';
import StopTransportModal from './StopTransportModal';

interface StopTransportViewProps {
    date: string;
    allocations: StopAllocation[];
    employees: Employee[];
    stops: MaintenanceStop[];
    shifts: (ShiftConfig | StopShift)[];
    onClose: () => void;
    onSaveAllocation: (allocId: string, data: Partial<StopAllocation>) => Promise<void>;
    onUpdateEmployees: (newList: Employee[]) => Promise<void>;
}

const StopTransportView: React.FC<StopTransportViewProps> = ({
    date, allocations, employees, stops, shifts, onClose, onSaveAllocation, onUpdateEmployees
}) => {
    const [editingAlloc, setEditingAlloc] = useState<StopAllocation | null>(null);

    const allTransportData = useMemo(() => {
        // Filtrar alocações para ESTA data
        const dateAllocations = allocations.filter(a => a.date === date);

        return dateAllocations.map(alloc => {
            const employee = employees.find(e => e.id === alloc.employeeId);
            const stop = stops.find(s => s.id === alloc.stopId);
            const shift = shifts.find(s => s.id === alloc.shiftId);

            if (!employee || !shift) return null;

            // Horário de embarque = início do turno (o ajuste por tempo de táxi
            // por empregado foi removido junto com os dados de endereço).
            const shiftStart = shift.startTime;
            const pickupTime = shiftStart;

            // Cálculo do Horário de Retorno Sugerido (Início + Duração)
            let suggestedReturnTime = '--:--';
            const duration = (shift as any).durationHours || (shift as any).duration || 0;

            if (duration > 0) {
                const [hours, minutes] = shiftStart.split(':').map(Number);
                const d = new Date();
                d.setHours(hours, minutes, 0, 0);
                d.setMinutes(d.getMinutes() + (duration * 60));
                suggestedReturnTime = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', hour12: false });
            }

            // Aplicar overrides se existirem
            const finalPickup = alloc.transport_pickup_override || pickupTime;
            const finalReturn = alloc.transport_return_override || suggestedReturnTime;

            return {
                alloc,
                employee,
                stop,
                shift,
                pickupTime: finalPickup,
                returnTime: finalReturn
            };
        }).filter(Boolean);
    }, [date, allocations, employees, stops, shifts]);

    const taxiUsers = allTransportData;

    const handleExport = () => {
        const formattedDate = new Date(date + 'T00:00:00').toLocaleDateString('pt-BR');
        // Apenas o nome do empregado como chave — o endereço é obtido por consulta
        // (PROCV) numa planilha Excel externa. Sem telefone/origem/destino.
        const headers = ["Data", "Horário", "Tipo", "Empregado", "Notas"];

        const idas = taxiUsers
            .filter((d: any) => !d?.alloc.transport_cancelled && !d?.alloc.transport_pickup_cancelled)
            .map((d: any) => ({
                data: formattedDate,
                horario: d?.pickupTime,
                tipo: "IDA",
                nome: d?.employee.name,
                notas: d?.alloc.transport_notes || ''
            }));

        const voltas = taxiUsers
            .filter((d: any) => !d?.alloc.transport_cancelled && !d?.alloc.transport_return_cancelled)
            .map((d: any) => ({
                data: formattedDate,
                horario: d?.returnTime,
                tipo: "VOLTA",
                nome: d?.employee.name,
                notas: d?.alloc.transport_notes || ''
            }));

        // Ordenar por tipo (IDA primeiro) e depois por nome
        const sortedIdas = [...idas].sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
        const sortedVoltas = [...voltas].sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));

        const rows = [...sortedIdas, ...sortedVoltas].map(r => [
            r.data,
            r.horario,
            r.tipo,
            r.nome,
            r.notas
        ]);

        const csvContent = [headers, ...rows].map(e => e.join(";")).join("\n");
        const blob = new Blob(["\ufeff" + csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement("a");
        const url = URL.createObjectURL(blob);
        link.setAttribute("href", url);
        link.setAttribute("download", `transporte_parada_${date}.csv`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-0 md:p-4">
            <div className="bg-white rounded-none md:rounded-xl shadow-2xl w-full md:max-w-6xl h-full md:h-auto md:max-h-[90vh] overflow-hidden flex flex-col border-0 md:border border-slate-200">
                {/* Header */}
                <div className="bg-slate-900 p-3 md:p-4 border-b border-slate-700 flex justify-between items-center">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-blue-600 rounded-lg shadow-lg shadow-blue-500/20">
                            <Car className="text-white" size={20} />
                        </div>
                        <div>
                            <h3 className="font-bold text-white text-base md:text-lg">Planilha de Transporte</h3>
                            <p className="text-slate-400 text-[10px] md:text-xs font-medium uppercase tracking-wider">
                                {new Date(date + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={handleExport}
                            className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 md:px-4 md:py-2 rounded-lg text-xs md:text-sm font-bold flex items-center gap-2 transition-all border border-slate-700"
                        >
                            <Download size={18} /> <span className="hidden sm:inline">Exportar CSV</span>
                        </button>
                        <button onClick={onClose} className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-all">
                            <X size={24} />
                        </button>
                    </div>
                </div>

                {/* Grid Content */}
                <div className="flex-1 overflow-auto p-4 bg-slate-50 space-y-6">
                    {/* Lista Principal (Utilizam Táxi) */}
                    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                        <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
                            <Car size={16} className="text-blue-600" />
                            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Agendamentos de Táxi</h4>
                        </div>
                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                    <tr className="bg-slate-100 border-b border-slate-200 text-slate-500">
                                        <th className="p-3 font-bold uppercase">Empregado</th>
                                        <th className="p-3 font-bold uppercase text-center">Embarque</th>
                                        <th className="p-3 font-bold uppercase text-center">Retorno</th>
                                        <th className="p-3 font-bold uppercase">Notas</th>
                                        <th className="p-3 font-bold uppercase text-right">Ações</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {taxiUsers.map((d, idx) => d && (
                                        <tr key={idx} className={`border-b border-slate-100 transition-colors ${d.alloc.transport_pickup_cancelled && d.alloc.transport_return_cancelled ? 'bg-slate-50 opacity-60' : 'hover:bg-slate-50'}`}>
                                            <td className="p-3">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-8 h-8 rounded-full overflow-hidden border border-slate-200">
                                                        <EmployeeAvatar photoUrl={d.employee.photoUrl} name={d.employee.shortName} className="w-full h-full" />
                                                    </div>
                                                    <div>
                                                        <div className={`font-bold text-slate-800 ${d.alloc.transport_pickup_cancelled && d.alloc.transport_return_cancelled ? 'line-through' : ''}`}>{d.employee.shortName}</div>
                                                        <div className="text-[10px] text-slate-400 uppercase">{d.shift.name} • {d.stop?.name}</div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="p-3 text-center">
                                                <span className={`px-2 py-1 rounded font-bold ${d.alloc.transport_pickup_override ? 'bg-blue-100 text-blue-700 border border-blue-200' : 'bg-slate-100 text-slate-600'} ${d.alloc.transport_pickup_cancelled ? 'line-through opacity-50' : ''}`}>
                                                    {d.pickupTime}
                                                </span>
                                            </td>
                                            <td className="p-3 text-center">
                                                <span className={`px-2 py-1 rounded font-bold ${d.alloc.transport_return_override ? 'bg-amber-100 text-amber-700 border border-amber-200' : 'bg-slate-100 text-slate-600'} ${d.alloc.transport_return_cancelled ? 'line-through opacity-50' : ''}`}>
                                                    {d.returnTime}
                                                </span>
                                            </td>
                                            <td className="p-3">
                                                <div className="text-slate-500 truncate max-w-[150px]" title={d.alloc.transport_notes}>
                                                    {d.alloc.transport_notes || '-'}
                                                </div>
                                            </td>
                                            <td className="p-3 text-right flex items-center justify-end gap-1">
                                                <button
                                                    onClick={() => onSaveAllocation(d.alloc.id, { transport_pickup_cancelled: !d.alloc.transport_pickup_cancelled })}
                                                    className={`p-1.5 rounded-lg transition-all flex flex-col items-center gap-0.5 ${d.alloc.transport_pickup_cancelled ? 'bg-red-50 text-red-600' : 'text-slate-400 hover:text-blue-600 hover:bg-blue-50'}`}
                                                    title={d.alloc.transport_pickup_cancelled ? "Ativar Vinda" : "Cancelar Vinda"}
                                                >
                                                    <Car size={14} />
                                                    <span className="text-[8px] font-bold">VINDA</span>
                                                </button>
                                                <button
                                                    onClick={() => onSaveAllocation(d.alloc.id, { transport_return_cancelled: !d.alloc.transport_return_cancelled })}
                                                    className={`p-1.5 rounded-lg transition-all flex flex-col items-center gap-0.5 ${d.alloc.transport_return_cancelled ? 'bg-red-50 text-red-600' : 'text-slate-400 hover:text-blue-600 hover:bg-blue-50'}`}
                                                    title={d.alloc.transport_return_cancelled ? "Ativar Volta" : "Cancelar Volta"}
                                                >
                                                    <Car size={14} className="rotate-180" />
                                                    <span className="text-[8px] font-bold">VOLTA</span>
                                                </button>
                                                <div className="w-px h-6 bg-slate-200 mx-1"></div>
                                                <button
                                                    onClick={() => setEditingAlloc(d.alloc)}
                                                    className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all"
                                                    title="Editar Transporte"
                                                >
                                                    <Edit2 size={16} />
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile View */}
                        <div className="md:hidden divide-y divide-slate-100">
                            {taxiUsers.map((d, idx) => d && (
                                <div key={idx} className={`p-4 space-y-3 ${d.alloc.transport_pickup_cancelled && d.alloc.transport_return_cancelled ? 'bg-slate-50 opacity-60' : ''}`}>
                                    <div className="flex justify-between items-start">
                                        <div className="flex items-center gap-3">
                                            <div className="w-10 h-10 rounded-full overflow-hidden border border-slate-200">
                                                <EmployeeAvatar photoUrl={d.employee.photoUrl} name={d.employee.shortName} className="w-full h-full" />
                                            </div>
                                            <div>
                                                <div className={`font-bold text-slate-800 ${d.alloc.transport_pickup_cancelled && d.alloc.transport_return_cancelled ? 'line-through' : ''}`}>{d.employee.shortName}</div>
                                                <div className="text-[10px] text-slate-400 uppercase">{d.shift.name} • {d.stop?.name}</div>
                                            </div>
                                        </div>
                                        <div className="flex gap-1">
                                            <button
                                                onClick={() => setEditingAlloc(d.alloc)}
                                                className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all"
                                            >
                                                <Edit2 size={18} />
                                            </button>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2">
                                        <div className={`p-2 rounded-lg border ${d.alloc.transport_pickup_override ? 'bg-blue-50 border-blue-100' : 'bg-slate-50 border-slate-100'}`}>
                                            <div className="text-[8px] font-bold text-slate-400 uppercase mb-1">Embarque</div>
                                            <div className={`font-bold text-sm ${d.alloc.transport_pickup_cancelled ? 'line-through text-slate-400' : 'text-blue-700'}`}>
                                                {d.pickupTime}
                                            </div>
                                        </div>
                                        <div className={`p-2 rounded-lg border ${d.alloc.transport_return_override ? 'bg-amber-50 border-amber-100' : 'bg-slate-50 border-slate-100'}`}>
                                            <div className="text-[8px] font-bold text-slate-400 uppercase mb-1">Retorno</div>
                                            <div className={`font-bold text-sm ${d.alloc.transport_return_cancelled ? 'line-through text-slate-400' : 'text-amber-700'}`}>
                                                {d.returnTime}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex gap-2 pt-2">
                                        <button
                                            onClick={() => onSaveAllocation(d.alloc.id, { transport_pickup_cancelled: !d.alloc.transport_pickup_cancelled })}
                                            className={`flex-1 py-2 rounded-lg font-bold text-[10px] transition-all flex items-center justify-center gap-2 ${d.alloc.transport_pickup_cancelled ? 'bg-red-50 text-red-600 border border-red-100' : 'bg-blue-50 text-blue-600 border border-blue-100'}`}
                                        >
                                            <Car size={14} /> {d.alloc.transport_pickup_cancelled ? "ATIVAR VINDA" : "CANCELAR VINDA"}
                                        </button>
                                        <button
                                            onClick={() => onSaveAllocation(d.alloc.id, { transport_return_cancelled: !d.alloc.transport_return_cancelled })}
                                            className={`flex-1 py-2 rounded-lg font-bold text-[10px] transition-all flex items-center justify-center gap-2 ${d.alloc.transport_return_cancelled ? 'bg-red-50 text-red-600 border border-red-100' : 'bg-amber-50 text-amber-600 border border-amber-100'}`}
                                        >
                                            <Car size={14} className="rotate-180" /> {d.alloc.transport_return_cancelled ? "ATIVAR VOLTA" : "CANCELAR VOLTA"}
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>

                        {taxiUsers.length === 0 && (
                            <div className="p-10 text-center">
                                <div className="flex flex-col items-center gap-2">
                                    <div className="p-2 bg-slate-100 rounded-full">
                                        <AlertTriangle size={24} className="text-slate-300" />
                                    </div>
                                    <div className="text-slate-400 font-medium">Nenhum funcionário agendado para táxi.</div>
                                </div>
                            </div>
                        )}
                    </div>

                </div>

                {/* Footer Info */}
                <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col md:flex-row justify-between items-center gap-4 text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                    <div className="flex gap-4">
                        <div className="flex items-center gap-2">
                            <span className="w-3 h-3 bg-blue-100 border border-blue-200 rounded"></span> Horário Ajustado Manualmente
                        </div>
                    </div>
                    <div className="text-center md:text-right">
                        Total: {allTransportData.length} agendamentos
                    </div>
                </div>
            </div>

            {/* Modal de Edição de Alocação Específica */}
            {editingAlloc && (
                <StopTransportModal
                    isOpen={true}
                    onClose={() => setEditingAlloc(null)}
                    allocation={editingAlloc}
                    employee={employees.find(e => e.id === editingAlloc.employeeId)!}
                    shift={shifts.find(s => s.id === editingAlloc.shiftId)!}
                    onSave={onSaveAllocation}
                />
            )}
        </div>
    );
};

export default StopTransportView;
