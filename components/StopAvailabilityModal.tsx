import React, { useState, useMemo } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { supabase } from '../supabase';
import { Users, X, Search, Calendar, UserPlus, UserMinus, Plus } from 'lucide-react';
import { Employee, AbsenceType, Sector } from '../types';
import { getTodayLocal, formatDate } from '../utils/dateUtils';
import { isEmployeeRetiredOnDate } from '../utils/scheduleUtils';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { stopService } from '../services/StopService';

interface StopAvailabilityModalProps {
    date: string;
    employees: Employee[];
    absenceTypes: AbsenceType[];
    currentSector: Sector;
    currentUser: { id: string, name: string } | null;
    onUpdateEmployees: (newEmployeeList: Employee[]) => Promise<void>;
    onClose: () => void;
}

const StopAvailabilityModal: React.FC<StopAvailabilityModalProps> = ({
    date,
    employees,
    absenceTypes,
    currentSector,
    currentUser,
    onUpdateEmployees,
    onClose
}) => {
    const [searchTerm, setSearchTerm] = useState('');
    const [isRecruiting, setIsRecruiting] = useState(false);
    const [selectedEmployeeForRecruitment, setSelectedEmployeeForRecruitment] = useState<Employee | null>(null);
    const [recruitmentStartDate, setRecruitmentStartDate] = useState(date);
    const [recruitmentEndDate, setRecruitmentEndDate] = useState(date);

    const toast = useToast();
    const confirm = useConfirm();

    const paradaAbsence = absenceTypes.find(a => a.name === 'PARADA' || a.name === 'PARADA DE MANUTENÇÃO');

    // Funcionários que já têm PARADA nesta data OU são de APOIO
    const availableEmployees = useMemo(() => {
        return employees.filter(emp =>
            emp.isSupport ||
            (emp.history?.records || []).some(r =>
                r.type === 'AUSENCIA' &&
                (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO') &&
                r.startDate <= date &&
                (!r.endDate || r.endDate >= date)
            )
        ).sort((a, b) => (a.shortName || a.name).localeCompare(b.shortName || b.name));
    }, [employees, date]);

    // Candidatos para recrutamento (quem NÃO tem PARADA DE MANUTENÇÃO nesta data)
    const recruitmentCandidates = useMemo(() => {
        const term = searchTerm.toLowerCase();
        return employees.filter(emp =>
            !availableEmployees.some(ae => ae.id === emp.id) &&
            (emp.name.toLowerCase().includes(term) ||
                (emp.shortName && emp.shortName.toLowerCase().includes(term)) ||
                emp.matricula.includes(term))
        ).sort((a, b) => (a.shortName || a.name).localeCompare(b.shortName || b.name));
    }, [employees, availableEmployees, searchTerm]);

    const handleAddParada = async () => {
        if (!selectedEmployeeForRecruitment) return;
        if (!paradaAbsence) {
            toast.error('Tipo de ausência "PARADA" não encontrado.');
            return;
        }

        const confirmed = await confirm({
            title: 'Confirmar Recrutamento',
            message: `Deseja adicionar o status de ${paradaAbsence.name} para ${selectedEmployeeForRecruitment.shortName || selectedEmployeeForRecruitment.name} no período de ${formatDate(recruitmentStartDate)} até ${formatDate(recruitmentEndDate)}?`,
            confirmLabel: 'Confirmar',
            cancelLabel: 'Cancelar'
        });

        if (confirmed) {
            const newRecord: any = {
                id: crypto.randomUUID(),
                sectorId: currentSector.id,
                type: 'AUSENCIA',
                value: paradaAbsence.name,
                startDate: recruitmentStartDate,
                endDate: recruitmentEndDate,
                comment: 'Recrutado via escala de parada'
            };

            const updatedEmployee = {
                ...selectedEmployeeForRecruitment,
                history: {
                    ...selectedEmployeeForRecruitment.history,
                    records: [...selectedEmployeeForRecruitment.history.records, newRecord]
                }
            };

            const newEmployees = employees.map(e => e.id === selectedEmployeeForRecruitment.id ? updatedEmployee : e);
            await onUpdateEmployees(newEmployees);
            toast.success(`${selectedEmployeeForRecruitment.shortName || selectedEmployeeForRecruitment.name} recrutado com sucesso!`);
            setSearchTerm('');
            setIsRecruiting(false);
            setSelectedEmployeeForRecruitment(null);
        }
    };

    const handleRemoveParada = async (employee: Employee) => {
        const recordsToRemove = employee.history.records.filter(r =>
            r.type === 'AUSENCIA' &&
            (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO') &&
            r.startDate <= date &&
            (!r.endDate || r.endDate >= date)
        );

        if (recordsToRemove.length === 0) return;

        // Buscar alocações afetadas por esses registros
        let affectedAllocations: any[] = [];
        for (const record of recordsToRemove) {
            const { data } = await supabase
                .from('stop_allocations')
                .select(`
                    id, 
                    date,
                    maintenance_stops ( name )
                `)
                .eq('employee_id', employee.id)
                .gte('date', record.startDate)
                .lte('date', record.endDate || '9999-12-31');

            if (data) affectedAllocations = [...affectedAllocations, ...data];
        }

        let message = `Deseja remover o status de Parada de ${employee.shortName || employee.name} para esta data?`;
        if (affectedAllocations.length > 0) {
            const stops = Array.from(new Set(affectedAllocations.map((a: any) => a.maintenance_stops?.name || 'Parada')));
            message = `Atenção: A remoção deste status de Parada removerá ${affectedAllocations.length} alocações deste funcionário nas seguintes paradas: ${stops.join(', ')}. Deseja continuar?`;
        }

        const confirmed = await confirm({
            title: 'Remover Disponibilidade',
            message: message,
            isDanger: true,
            confirmLabel: 'Remover',
            cancelLabel: 'Cancelar'
        });

        if (confirmed) {
            // Remover alocações primeiro
            if (affectedAllocations.length > 0) {
                // Usar o serviço para garantir auditoria e sincronização de estatísticas
                for (const alloc of affectedAllocations) {
                    await stopService.deleteAllocation(alloc.id, {
                        id: currentUser?.id || 'system',
                        name: currentUser?.name || 'Sistema',
                        sectorId: currentSector.id
                    });
                }
            }

            const recordIdsToRemove = new Set(recordsToRemove.map(r => r.id));
            const updatedEmployee = {
                ...employee,
                history: {
                    ...employee.history,
                    records: employee.history.records.filter(r => !recordIdsToRemove.has(r.id))
                }
            };

            const newEmployees = employees.map(e => e.id === employee.id ? updatedEmployee : e);
            await onUpdateEmployees(newEmployees);
            toast.success(`Disponibilidade e ${affectedAllocations.length} alocações removidas.`);
        }
    };

    // formatDate importado de dateUtils.ts

    return (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
            <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in duration-200">
                {/* Header */}
                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                    <div>
                        <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                            <Users className="text-blue-600" size={24} />
                            Disponibilidade para Parada
                        </h2>
                        <div className="flex items-center gap-2 mt-1 text-slate-500 font-medium">
                            <Calendar size={16} />
                            {formatDate(date)}
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-2 hover:bg-slate-200 rounded-full transition-colors text-slate-400 hover:text-slate-600"
                    >
                        <X size={24} />
                    </button>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-hidden flex flex-col">
                    {/* Tabs / Search area */}
                    <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                            <button
                                onClick={() => setIsRecruiting(false)}
                                className={`px-4 py-1.5 rounded-lg text-sm font-bold transition-all ${!isRecruiting ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                            >
                                Disponíveis ({availableEmployees.length})
                            </button>
                            <button
                                onClick={() => setIsRecruiting(true)}
                                className={`px-4 py-1.5 rounded-lg text-sm font-bold transition-all ${isRecruiting ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                            >
                                Recrutar
                            </button>
                        </div>

                        {isRecruiting && (
                            <div className="relative flex-1 max-w-xs">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                                <input
                                    autoFocus
                                    type="text"
                                    maxLength={50}
                                    placeholder="Buscar funcionário..."
                                    className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-10 pr-4 py-2 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                />
                            </div>
                        )}
                    </div>

                    {/* List Section */}
                    <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
                        {!isRecruiting ? (
                            <div className="space-y-3">
                                {availableEmployees.length === 0 ? (
                                    <div className="text-center py-12 text-slate-400">
                                        <Users size={48} className="mx-auto opacity-10 mb-4" />
                                        <p className="font-medium">Nenhum funcionário disponível para esta data.</p>
                                        <p className="text-sm">Clique em "Recrutar" para adicionar funcionários.</p>
                                    </div>
                                ) : (
                                    availableEmployees.map(emp => {
                                        const record = (emp.history?.records || []).find(r =>
                                            r.type === 'AUSENCIA' &&
                                            (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO') &&
                                            r.startDate <= date &&
                                            (!r.endDate || r.endDate >= date)
                                        );

                                        return (
                                            <div key={emp.id} className="flex items-center gap-4 p-3 bg-white border border-slate-200 rounded-xl hover:border-blue-200 hover:shadow-sm transition-all group">
                                                <EmployeeAvatar
                                                    photoUrl={emp.photoUrl}
                                                    name={emp.shortName || emp.name}
                                                    className="w-12 h-12 rounded-full border border-slate-200 flex-shrink-0"
                                                    grayscale={isEmployeeRetiredOnDate(emp, getTodayLocal())}
                                                />
                                                <div className="flex-1 min-w-0">
                                                    <div className="font-bold text-slate-800 truncate">{emp.shortName || emp.name}</div>
                                                    <div className="flex items-center gap-2 text-[10px] text-slate-500 font-medium">
                                                        <span className="bg-slate-100 px-1.5 py-0.5 rounded uppercase tracking-wider">{emp.matricula}</span>
                                                        <span>•</span>
                                                        <span className="text-blue-600">
                                                            {record?.startDate === record?.endDate
                                                                ? `Apenas em ${formatDate(record?.startDate || '')}`
                                                                : `De ${formatDate(record?.startDate || '')} até ${formatDate(record?.endDate || '...')}`}
                                                        </span>
                                                        <span className="bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded text-[8px] font-bold">{record?.value || 'PARADA'}</span>
                                                    </div>
                                                </div>
                                                <button
                                                    onClick={() => handleRemoveParada(emp)}
                                                    className="p-2 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all opacity-0 group-hover:opacity-100"
                                                    title="Remover Disponibilidade"
                                                >
                                                    <UserMinus size={20} />
                                                </button>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        ) : (
                            <div className="space-y-2">
                                {selectedEmployeeForRecruitment ? (
                                    <div className="bg-blue-50/50 p-6 rounded-2xl border border-blue-100 flex flex-col gap-6 animate-in slide-in-from-right-4 duration-300">
                                        <div className="flex items-center gap-4">
                                            <EmployeeAvatar
                                                photoUrl={selectedEmployeeForRecruitment.photoUrl}
                                                name={selectedEmployeeForRecruitment.shortName || selectedEmployeeForRecruitment.name}
                                                className="w-16 h-16 rounded-full border border-blue-200"
                                            />
                                            <div>
                                                <div className="text-lg font-bold text-slate-800">{selectedEmployeeForRecruitment.shortName || selectedEmployeeForRecruitment.name}</div>
                                                <div className="text-sm text-slate-500 font-medium">{selectedEmployeeForRecruitment.matricula}</div>
                                            </div>
                                            <button
                                                onClick={() => setSelectedEmployeeForRecruitment(null)}
                                                className="ml-auto p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-200/50 rounded-full transition-all"
                                            >
                                                <X size={18} />
                                            </button>
                                        </div>

                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="space-y-1.5">
                                                <label className="text-xs font-bold text-blue-900 uppercase tracking-wider ml-1">Início</label>
                                                <div className="relative">
                                                    <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-blue-400" size={16} />
                                                    <input
                                                        type="date"
                                                        className="w-full bg-white border border-blue-200 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:ring-4 focus:ring-blue-100 focus:border-blue-500 outline-none transition-all font-medium text-slate-700 shadow-sm"
                                                        value={recruitmentStartDate}
                                                        onChange={(e) => setRecruitmentStartDate(e.target.value)}
                                                    />
                                                </div>
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className="text-xs font-bold text-blue-900 uppercase tracking-wider ml-1">Fim</label>
                                                <div className="relative">
                                                    <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-blue-400" size={16} />
                                                    <input
                                                        type="date"
                                                        className="w-full bg-white border border-blue-200 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:ring-4 focus:ring-blue-100 focus:border-blue-500 outline-none transition-all font-medium text-slate-700 shadow-sm"
                                                        value={recruitmentEndDate}
                                                        onChange={(e) => setRecruitmentEndDate(e.target.value)}
                                                    />
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex gap-3 mt-2">
                                            <button
                                                onClick={() => setSelectedEmployeeForRecruitment(null)}
                                                className="flex-1 px-4 py-3 bg-white border border-slate-200 text-slate-600 font-bold rounded-xl hover:bg-slate-50 transition-all text-sm uppercase tracking-wide"
                                            >
                                                Escolher Outro
                                            </button>
                                            <button
                                                onClick={handleAddParada}
                                                className="flex-2 px-8 py-3 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 transition-all text-sm uppercase tracking-wide flex items-center justify-center gap-2 shadow-lg shadow-blue-200"
                                            >
                                                <UserPlus size={18} />
                                                Confirmar Período
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <>
                                        {recruitmentCandidates.length === 0 ? (
                                            <div className="text-center py-12 text-slate-400 italic">
                                                Nenhum candidato encontrado.
                                            </div>
                                        ) : (
                                            recruitmentCandidates.map(emp => (
                                                <button
                                                    key={emp.id}
                                                    onClick={() => {
                                                        setSelectedEmployeeForRecruitment(emp);
                                                        setRecruitmentStartDate(date);
                                                        setRecruitmentEndDate(date);
                                                    }}
                                                    className="w-full flex items-center gap-4 p-3 hover:bg-blue-50 border border-transparent hover:border-blue-100 rounded-xl transition-all group text-left"
                                                >
                                                    <EmployeeAvatar
                                                        photoUrl={emp.photoUrl}
                                                        name={emp.shortName || emp.name}
                                                        className="w-10 h-10 rounded-full border border-slate-200 flex-shrink-0"
                                                        grayscale={isEmployeeRetiredOnDate(emp, getTodayLocal())}
                                                    />
                                                    <div className="flex-1 min-w-0">
                                                        <div className="font-bold text-slate-700 group-hover:text-blue-600 transition-colors truncate">{emp.shortName || emp.name}</div>
                                                        <div className="text-[10px] text-slate-500 font-medium">{emp.matricula}</div>
                                                    </div>
                                                    <div className="p-2 text-blue-500 opacity-0 group-hover:opacity-100 transition-all transform translate-x-1 group-hover:translate-x-0">
                                                        <Plus size={20} />
                                                    </div>
                                                </button>
                                            ))
                                        )}
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* Footer */}
                <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end">
                    <button
                        onClick={onClose}
                        className="px-6 py-2 bg-white border border-slate-200 text-slate-600 font-bold rounded-xl hover:bg-slate-100 transition-all shadow-sm"
                    >
                        Fechar
                    </button>
                </div>
            </div>
        </div>
    );
};

export default StopAvailabilityModal;
