import React, { useState, useEffect, useRef } from 'react';
import { Employee, Sector } from '../types';
import { X, Camera, Loader2, MapPin, Phone, User, Search, Save, Trash2, Car } from 'lucide-react';
import { supabase } from '../supabase';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { compressImage } from '../utils/imageUtils';

interface SupportEmployeeModalProps {
    isOpen: boolean;
    onClose: () => void;
    employee?: Employee;
    currentSector: Sector;
    onSave: (employee: Employee) => void;
    onDelete?: (id: string) => void;
}

const SupportEmployeeModal: React.FC<SupportEmployeeModalProps> = ({
    isOpen,
    onClose,
    employee,
    currentSector,
    onSave,
    onDelete
}) => {
    const [formData, setFormData] = useState<Partial<Employee>>({
        name: '',
        shortName: '',
        key: '',
        matricula: '',
        status: 'ACTIVE',
        isSupport: true,
        sectorId: currentSector.id,
        history: { absences: [], swaps: [], reinforcements: [], records: [] }
    });

    const [isUploading, setIsUploading] = useState(false);
    const [loadingCep, setLoadingCep] = useState(false);
    const [saving, setSaving] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const toast = useToast();
    const confirm = useConfirm();

    useEffect(() => {
        if (employee) {
            setFormData(employee);
        } else {
            setFormData({
                name: '',
                shortName: '',
                key: '',
                matricula: '',
                status: 'ACTIVE',
                isSupport: true,
                sectorId: currentSector.id,
                history: { absences: [], swaps: [], reinforcements: [], records: [] }
            });
        }
    }, [employee, currentSector.id, isOpen]);

    const handleInputChange = (field: keyof Employee, value: any) => {
        setFormData(prev => ({ ...prev, [field]: value }));
    };

    const handleSave = async () => {
        if (!formData.matricula || !formData.shortName) {
            toast.error('Preencha os campos obrigatórios (Nome de Guerra e Matrícula)');
            return;
        }

        setSaving(true);
        try {
            const dbData = {
                id: formData.id || crypto.randomUUID(),
                sector_id: currentSector.id,
                name: formData.shortName.toUpperCase(), // nome completo removido: espelha o nome de guerra
                short_name: formData.shortName.toUpperCase(),
                key: formData.key?.toUpperCase() || '',
                matricula: formData.matricula.toUpperCase(),
                status: formData.status,
                is_support: true
            };

            const { data, error } = await supabase
                .from('employees')
                .upsert([dbData])
                .select();

            if (error) throw error;

            if (data) {
                const savedEmployee: Employee = {
                    ...formData,
                    id: data[0].id,
                    name: data[0].name,
                    shortName: data[0].short_name,
                    key: data[0].key,
                    matricula: data[0].matricula,
                    isSupport: data[0].is_support,
                    sectorId: data[0].sector_id,
                    history: formData.history || { absences: [], swaps: [], reinforcements: [], records: [] }
                } as Employee;
                onSave(savedEmployee);
                onClose();
                toast.success('Empregado de apoio salvo com sucesso');
            }
        } catch (error: any) {
            toast.error('Erro ao salvar: ' + error.message);
        } finally {
            setSaving(false);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <div className="bg-white border border-slate-200 w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in duration-200">
                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                    <div className="flex items-center gap-3">
                        <div className="bg-amber-100 p-2 rounded-lg">
                            <User className="text-amber-600" size={24} />
                        </div>
                        <div>
                            <h3 className="text-xl font-bold text-slate-800">
                                {employee ? 'Editar Empregado de Apoio' : 'Novo Empregado de Apoio'}
                            </h3>
                            <p className="text-slate-500 text-xs">Cadastro completo para escalas e transporte.</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="text-slate-400 hover:text-slate-600 p-2 hover:bg-slate-200 rounded-full transition-colors">
                        <X size={24} />
                    </button>
                </div>

                <div className="p-6 overflow-y-auto flex-1">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="md:col-span-2">
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1 ml-1">Nome de Guerra *</label>
                            <input
                                type="text"
                                value={formData.shortName}
                                onChange={e => handleInputChange('shortName', e.target.value.toUpperCase())}
                                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-slate-700 font-bold focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                                placeholder="NOME DE GUERRA"
                                maxLength={20}
                            />
                        </div>
                        <div>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1 ml-1">Matrícula *</label>
                            <input
                                type="text"
                                value={formData.matricula}
                                onChange={e => handleInputChange('matricula', e.target.value.replace(/\D/g, '').slice(0, 7))}
                                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-slate-700 font-mono focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                                placeholder="MATRÍCULA"
                                maxLength={7}
                            />
                        </div>
                        <div>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1 ml-1">Chave</label>
                            <input
                                type="text"
                                value={formData.key}
                                onChange={e => handleInputChange('key', e.target.value.toUpperCase())}
                                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-slate-700 font-mono focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                                placeholder="CHAVE"
                                maxLength={4}
                            />
                        </div>
                    </div>
                </div>

                <div className="p-6 bg-slate-50 border-t border-slate-100 flex justify-between items-center">
                    {employee && onDelete ? (
                        <button
                            onClick={() => onDelete(employee.id)}
                            className="flex items-center gap-2 px-4 py-2 text-red-600 hover:bg-red-50 rounded-xl transition-all font-bold text-sm"
                        >
                            <Trash2 size={18} />
                            Excluir
                        </button>
                    ) : <div />}
                    <div className="flex gap-3">
                        <button
                            onClick={onClose}
                            className="px-6 py-2.5 text-slate-600 hover:bg-slate-200 rounded-xl text-sm font-bold transition-all"
                        >
                            Cancelar
                        </button>
                        <button
                            onClick={handleSave}
                            disabled={saving}
                            className="px-8 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-xl text-sm font-bold shadow-lg shadow-blue-900/20 transition-all flex items-center gap-2"
                        >
                            {saving ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}
                            Salvar Empregado
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default SupportEmployeeModal;
