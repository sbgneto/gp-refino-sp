
import React, { useState } from 'react';
import {
    Plus, Trash2, ShieldCheck, Calendar, User,
    ChevronLeft, Loader2, AlertCircle, Clock
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useRoleDelegations, ROLE_DELEGATIONS_QUERY_KEY } from '../hooks/useRoleDelegations';
import { supabase } from '../supabase';
import { useConfirm } from './ConfirmProvider';
import { useToast } from './ToastProvider';
import { Sector, SectorUser, UserRole } from '../types';
import { auditService } from '../services/AuditService';
import { toLocalISOString } from '../utils/dateUtils';

interface DelegationViewProps {
    currentSector: Sector;
    currentUser: SectorUser;
    users: SectorUser[];
    onBack: () => void;
}

const DelegationView: React.FC<DelegationViewProps> = ({
    currentSector,
    currentUser,
    users,
    onBack
}) => {
    const confirm = useConfirm();
    const toast = useToast();
    const queryClient = useQueryClient();

    const { data: delegations = [], isLoading } = useRoleDelegations(currentSector.id);

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [formData, setFormData] = useState({
        delegateId: '',
        role: (currentUser.role === UserRole.ADMIN ? UserRole.GERENTE : currentUser.role) as UserRole,
        startsAt: toLocalISOString(new Date()),
        endsAt: toLocalISOString(new Date())
    });
    const [isSaving, setIsSaving] = useState(false);

    const ROLE_RANK = {
        [UserRole.ADMIN]: 1,
        [UserRole.GERENTE]: 2,
        [UserRole.COORDENADOR]: 3,
        [UserRole.SUPERVISOR]: 4,
        [UserRole.FACILITADOR]: 5,
        [UserRole.EMPREGADO]: 6,
    };

    const handleSave = async () => {
        if (!formData.delegateId) {
            toast.error('Selecione um delegado.');
            return;
        }

        // Impedir que um delegado delegue sua função (recursividade)
        const targetUser = users.find(u => u.id === formData.delegateId);
        if (targetUser?.isDelegate) {
            toast.error('Este usuário já é um delegado e não pode receber novas delegações.');
            return;
        }

        setIsSaving(true);
        try {
            const delegationData = {
                sector_id: currentSector.id,
                delegator_id: currentUser.id,
                delegate_id: formData.delegateId,
                role: formData.role,
                starts_at: new Date(formData.startsAt + 'T00:00:00').toISOString(),
                ends_at: new Date(formData.endsAt + 'T23:59:59').toISOString(),
                created_by: currentUser.id
            };

            const { error } = await supabase
                .from('role_delegations')
                .insert([delegationData]);

            if (error) throw error;

            auditService.log({
                action_type: 'INSERT',
                category: 'SECURITY',
                user_id: currentUser.id,
                user_name: currentUser.name,
                sector_id: currentSector.id,
                details: {
                    message: `Criou delegação de ${delegationData.role} para ${targetUser?.name}`,
                    delegation: delegationData
                }
            });

            toast.success('Delegação criada com sucesso.');
            setIsModalOpen(false);
            queryClient.invalidateQueries({ queryKey: ROLE_DELEGATIONS_QUERY_KEY });
        } catch (error: any) {
            console.error(error);
            toast.error('Erro ao salvar delegação: ' + error.message);
        } finally {
            setIsSaving(false);
        }
    };

    const handleDelete = async (id: string) => {
        const ok = await confirm({
            message: 'Tem certeza que deseja revogar esta delegação?',
            isDanger: true,
            confirmLabel: 'Revogar'
        });
        if (!ok) return;

        try {
            const { error } = await supabase
                .from('role_delegations')
                .delete()
                .eq('id', id);

            if (error) throw error;

            auditService.log({
                action_type: 'DELETE',
                category: 'SECURITY',
                user_id: currentUser.id,
                user_name: currentUser.name,
                sector_id: currentSector.id,
                details: { message: `Revogou delegação ID ${id}` }
            });

            toast.success('Delegação revogada.');
            queryClient.invalidateQueries({ queryKey: ROLE_DELEGATIONS_QUERY_KEY });
        } catch (error: any) {
            console.error(error);
            toast.error('Erro ao excluir: ' + error.message);
        }
    };

    const getStatusColor = (start: string, end: string) => {
        const now = new Date();
        const s = new Date(start);
        const e = new Date(end);

        if (now >= s && now <= e) return 'text-emerald-600 bg-emerald-50 border-emerald-100';
        if (now < s) return 'text-blue-600 bg-blue-50 border-blue-100';
        return 'text-slate-400 bg-slate-50 border-slate-100';
    };

    const getStatusText = (start: string, end: string) => {
        const now = new Date();
        const s = new Date(start);
        const e = new Date(end);

        if (now >= s && now <= e) return 'Ativa';
        if (now < s) return 'Agendada';
        return 'Expirada';
    };

    return (
        <div className="flex flex-col h-full bg-slate-50">
            {/* Header */}
            <div className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between shadow-sm shrink-0">
                <div className="flex items-center gap-4">
                    <button onClick={onBack} className="p-2 hover:bg-slate-100 rounded-full transition-colors">
                        <ChevronLeft size={20} />
                    </button>
                    <div>
                        <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                            <ShieldCheck size={22} className="text-indigo-600" /> Delegações Temporárias
                        </h2>
                        <p className="text-xs text-slate-500">Gerencie substituições para períodos de férias ou afastamentos.</p>
                    </div>
                </div>
                <button
                    onClick={() => setIsModalOpen(true)}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 shadow-sm transition-all active:scale-95"
                >
                    <Plus size={18} /> Nova Delegação
                </button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6">
                <div className="max-w-5xl mx-auto">
                    {isLoading ? (
                        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
                            <Loader2 size={32} className="animate-spin mb-4" />
                            <p>Carregando delegações...</p>
                        </div>
                    ) : delegations.length === 0 ? (
                        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-12 text-center">
                            <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                                <ShieldCheck size={32} className="text-slate-300" />
                            </div>
                            <h3 className="text-lg font-bold text-slate-700">Nenhuma delegação ativa</h3>
                            <p className="text-slate-500 text-sm max-w-sm mx-auto mt-2">
                                Use delegações para permitir que outros membros assumam sua função temporariamente com todas as permissões necessárias.
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {delegations
                                .sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime())
                                .map(d => (
                                    <div key={d.id} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden hover:shadow-md transition-shadow">
                                        <div className="p-4 border-b border-slate-100 flex justify-between items-start">
                                            <div className="flex items-center gap-3">
                                                <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 font-bold">
                                                    {d.delegateName?.charAt(0)}
                                                </div>
                                                <div>
                                                    <h4 className="font-bold text-slate-800 leading-tight">{d.delegateName}</h4>
                                                    <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border inline-block mt-1 ${getStatusColor(d.startsAt, d.endsAt)}`}>
                                                        {getStatusText(d.startsAt, d.endsAt)}
                                                    </span>
                                                </div>
                                            </div>
                                            {currentUser.id === d.delegatorId && (
                                                <button
                                                    onClick={() => handleDelete(d.id)}
                                                    className="text-slate-400 hover:text-red-500 p-1.5 hover:bg-red-50 rounded-lg transition-all"
                                                    title="Revogar Delegação"
                                                >
                                                    <Trash2 size={16} />
                                                </button>
                                            )}
                                        </div>
                                        <div className="p-4 space-y-3">
                                            <div className="flex items-center gap-2 text-sm text-slate-600">
                                                <ShieldCheck size={14} className="text-indigo-500" />
                                                <span className="font-medium">Função:</span>
                                                <span className="font-bold text-slate-800">{d.role}</span>
                                            </div>
                                            <div className="flex items-center gap-2 text-sm text-slate-600">
                                                <Calendar size={14} className="text-blue-500" />
                                                <span className="font-medium">Período:</span>
                                                <span className="text-slate-800">
                                                    {new Date(d.startsAt).toLocaleDateString()} - {new Date(d.endsAt).toLocaleDateString()}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2 text-[11px] text-slate-400 pt-2 border-t border-slate-50 italic">
                                                <User size={12} />
                                                <span>Delegado por {d.delegatorName}</span>
                                            </div>
                                        </div>
                                    </div>
                                ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Modal de Criação */}
            {isModalOpen && (
                <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
                        <div className="px-6 py-4 border-b border-slate-100 bg-indigo-50 flex items-center justify-between">
                            <h3 className="text-lg font-bold text-indigo-900 flex items-center gap-2">
                                <Plus size={20} /> Nova Delegação
                            </h3>
                            <button onClick={() => setIsModalOpen(false)} className="text-indigo-400 hover:text-indigo-600">
                                <AlertCircle size={20} className="rotate-45" />
                            </button>
                        </div>

                        <div className="p-6 space-y-4">
                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Membro Substituto (Delegado)</label>
                                <select
                                    className="w-full border p-2.5 rounded-lg bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                                    value={formData.delegateId}
                                    onChange={e => setFormData({ ...formData, delegateId: e.target.value })}
                                >
                                    <option value="">Selecione um usuário...</option>
                                    {users
                                        .filter(u => u.id !== currentUser.id && u.sectorStatus === 'ACTIVE')
                                        .sort((a, b) => a.name.localeCompare(b.name))
                                        .map(u => (
                                            <option key={u.id} value={u.id}>
                                                {u.name} ({u.role}) {u.isDelegate ? '⚠️ Já é Delegado' : ''}
                                            </option>
                                        ))}
                                </select>
                                <p className="text-[10px] text-slate-400 mt-1">O substituto deve ser um membro ativo do setor.</p>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Função a Delegar</label>
                                <select
                                    className="w-full border p-2.5 rounded-lg bg-slate-50 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
                                    value={formData.role}
                                    onChange={e => setFormData({ ...formData, role: (e.target as HTMLSelectElement).value as UserRole })}
                                >
                                    {[UserRole.GERENTE, UserRole.COORDENADOR, UserRole.SUPERVISOR].map(r => {
                                        // Só permitir delegar papéis de nível igual ou inferior ao seu
                                        const canDelegateThisRole = currentUser.role === UserRole.ADMIN || ROLE_RANK[currentUser.role] <= ROLE_RANK[r];
                                        if (!canDelegateThisRole) return null;

                                        return (
                                            <option key={r} value={r}>
                                                {r === UserRole.GERENTE ? 'Gerente' : r === UserRole.COORDENADOR ? 'Coordenador' : 'Supervisor'}
                                            </option>
                                        );
                                    })}
                                </select>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Início</label>
                                    <div className="relative">
                                        <input
                                            type="date"
                                            className="w-full border p-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 focus:bg-white outline-none transition-all pr-10"
                                            value={formData.startsAt}
                                            onChange={e => setFormData({ ...formData, startsAt: e.target.value })}
                                        />
                                        <Clock size={16} className="absolute right-3 top-3 text-slate-400 pointer-events-none" />
                                    </div>
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Fim</label>
                                    <div className="relative">
                                        <input
                                            type="date"
                                            className="w-full border p-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 focus:bg-white outline-none transition-all pr-10"
                                            value={formData.endsAt}
                                            onChange={e => setFormData({ ...formData, endsAt: e.target.value })}
                                        />
                                        <Clock size={16} className="absolute right-3 top-3 text-slate-400 pointer-events-none" />
                                    </div>
                                </div>
                            </div>

                            <div className="bg-amber-50 border border-amber-100 p-3 rounded-lg flex gap-3">
                                <AlertCircle className="text-amber-500 shrink-0" size={18} />
                                <p className="text-[11px] text-amber-800 leading-normal">
                                    O delegado receberá as mesmas permissões da função escolhida durante o período selecionado.
                                    Ele poderá realizar alocações, aprovar membros e gerenciar o setor normalmente.
                                </p>
                            </div>
                        </div>

                        <div className="px-6 py-4 bg-slate-50 flex gap-3">
                            <button
                                onClick={() => setIsModalOpen(false)}
                                className="flex-1 px-4 py-2.5 rounded-lg font-bold text-slate-600 hover:bg-slate-200 transition-colors"
                            >
                                Cancelar
                            </button>
                            <button
                                onClick={handleSave}
                                disabled={isSaving}
                                className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-lg font-bold shadow-lg shadow-indigo-200 transition-all flex items-center justify-center gap-2 disabled:bg-slate-400"
                            >
                                {isSaving ? <Loader2 size={18} className="animate-spin" /> : <ShieldCheck size={18} />}
                                Confirmar
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default DelegationView;
