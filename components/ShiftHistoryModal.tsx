import React, { useEffect, useState } from 'react';
import { X, User, Activity, Clock, Loader2 } from 'lucide-react';
import { auditService, AuditLogEntry } from '../services/AuditService';
import { toLocalISOString } from '../utils/dateUtils';
import { UsageFeature } from '../types';

interface ShiftHistoryModalProps {
    isOpen: boolean;
    onClose: () => void;
    date: Date;
    shiftId: string;
    shiftName: string;
    sectorId: string;
}

const ShiftHistoryModal: React.FC<ShiftHistoryModalProps> = ({
    isOpen, onClose, date, shiftId, shiftName, sectorId
}) => {
    const [logs, setLogs] = useState<AuditLogEntry[]>([]);
    const [loading, setLoading] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');

    useEffect(() => {
        if (isOpen) {
            fetchLogs();
        }
    }, [isOpen, date, shiftId]);

    const fetchLogs = async () => {
        setLoading(true);
        const dateStr = toLocalISOString(date);

        // Fetch logs for the ENTIRE DATE (to include daily records like Absences)
        const { data } = await auditService.fetchLogs({
            sectorId,
            category: 'DATA',
            details: {
                date: dateStr
                // shiftId removed to fetch all shifts/records for the day
            },
            limit: 200 // Increased limit to accommodate all shifts
        });

        // Client-side filtering:
        // 1. Include if details.shiftId matches current shiftId
        // 2. Include if details.shiftId is MISSING (assumed to be a daily record like Absence, or legacy)
        // 3. EXCLUDE if details.shiftId exists but is DIFFERENT (belongs to another shift)
        const filteredLogs = data.filter(log => {
            const d = log.details || {};
            const logShiftId = d.shiftId || d.shift_id;

            // If it has a shiftId, it MUST match
            if (logShiftId) {
                return logShiftId === shiftId;
            }
            // If no shiftId, include it (e.g. Absences, or records created without context)
            // UPDATE: User requested "only events related to the shift". 
            // If we are strictly looking at shift history, maybe we should EXCLUDE daily records?
            // However, the issue described was likely seeing OTHER shifts' events.
            // Let's keep "include if missing" for now but fix the key mismatch which was the main culprit.
            return true;
        });

        setLogs(filteredLogs);
        setLoading(false);
    };

    const groupedLogs = React.useMemo(() => {
        const groups: Record<string, AuditLogEntry[]> = {};

        // Filter based on search term
        const searchFiltered = logs.filter(log => {
            if (!searchTerm) return true;
            const term = searchTerm.toLowerCase();
            const d = log.details || {};

            const empName = (d.employeeName || '').toLowerCase();
            const stationName = (d.stationName || '').toLowerCase();

            return empName.includes(term) || stationName.includes(term);
        });

        searchFiltered.forEach(log => {
            const dateObj = new Date(log.created_at as string);
            const dateLabel = dateObj.toLocaleDateString('pt-BR', {
                weekday: 'long',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric'
            });
            // Capitalize first letter
            const formattedLabel = dateLabel.charAt(0).toUpperCase() + dateLabel.slice(1);

            if (!groups[formattedLabel]) groups[formattedLabel] = [];
            groups[formattedLabel].push(log);
        });
        return groups;
    }, [logs, searchTerm]);

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col animate-in fade-in zoom-in duration-200">
                {/* Header */}
                <div className="flex items-center justify-between p-4 border-b border-slate-100">
                    <div className="flex items-center gap-3">
                        <div className="bg-blue-100 p-2 rounded-lg">
                            <Clock className="w-5 h-5 text-blue-600" />
                        </div>
                        <div>
                            <h2 className="text-lg font-bold text-slate-800">Histórico do Turno</h2>
                            <p className="text-sm text-slate-500">
                                {date.toLocaleDateString('pt-BR')} - {shiftName}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <input
                            type="text"
                            maxLength={50}
                            placeholder="Filtrar..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="px-3 py-1.5 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 w-48"
                        />
                        <button
                            onClick={onClose}
                            className="p-2 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-600 transition-colors"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-y-auto p-4">
                    {loading ? (
                        <div className="flex flex-col items-center justify-center h-40 gap-3 text-slate-400">
                            <Loader2 className="w-8 h-8 animate-spin" />
                            <span className="text-sm">Carregando histórico...</span>
                        </div>
                    ) : logs.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-40 gap-2 text-slate-400 border-2 border-dashed border-slate-100 rounded-xl">
                            <Activity className="w-8 h-8 opacity-50" />
                            <span className="text-sm">Nenhuma atividade registrada para este turno.</span>
                        </div>
                    ) : (
                        <div className="space-y-6">
                            {Object.entries(groupedLogs).map(([dateLabel, groupLogs]) => (
                                <div key={dateLabel}>
                                    {/* Date Divider */}
                                    <div className="flex items-center gap-4 mb-4 mt-2">
                                        <div className="h-px bg-slate-200 flex-1"></div>
                                        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider bg-slate-50 px-2 py-1 rounded border border-slate-200">
                                            {dateLabel}
                                        </span>
                                        <div className="h-px bg-slate-200 flex-1"></div>
                                    </div>

                                    {/* Logs for this date */}
                                    <div className="space-y-4">
                                        {groupLogs.map((log) => (
                                            <div key={log.id as string} className="flex gap-4 p-3 rounded-lg bg-slate-50 border border-slate-100 hover:border-blue-200 transition-colors">
                                                {/* Time */}
                                                <div className="flex flex-col items-center min-w-[60px] pt-1">
                                                    <span className="text-xs font-bold text-slate-700">
                                                        {new Date(log.created_at as string).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                                                    </span>
                                                    <div className="h-full w-px bg-slate-200 my-1"></div>
                                                </div>

                                                {/* Icon based on Action */}
                                                <div className="pt-1">
                                                    {getActionIcon(log.action_type)}
                                                </div>

                                                {/* Details */}
                                                <div className="flex-1">
                                                    <div className="flex justify-between items-start">
                                                        <span className="text-sm font-semibold text-slate-800">
                                                            {formatActionType(log.action_type, (log.details || {}).feature)}
                                                        </span>
                                                        <div className="flex items-center gap-1 text-xs text-slate-500 bg-white px-2 py-0.5 rounded border border-slate-200">
                                                            <User className="w-3 h-3" />
                                                            {log.user_name || 'Sistema'}
                                                        </div>
                                                    </div>

                                                    <p className="text-sm text-slate-600 mt-1">
                                                        {formatDetails(log)}
                                                    </p>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="p-4 border-t border-slate-100 bg-slate-50 rounded-b-xl flex justify-end">
                    <button
                        onClick={onClose}
                        className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-800 hover:bg-slate-200 rounded-lg transition-colors"
                    >
                        Fechar
                    </button>
                </div>
            </div>
        </div>
    );
};

// Helpers
const getActionIcon = (type: string) => {
    switch (type) {
        case 'ALLOCATION': return <div className="w-2 h-2 rounded-full bg-green-500 mt-1.5" />;
        case 'DEALLOCATION': return <div className="w-2 h-2 rounded-full bg-red-500 mt-1.5" />;
        case 'AUTO_ALLOCATION': return <div className="w-2 h-2 rounded-full bg-purple-500 mt-1.5" />;
        case 'SHIFT_RELEASE': return <div className="w-2 h-2 rounded-full bg-blue-500 mt-1.5" />;
        default: return <div className="w-2 h-2 rounded-full bg-slate-400 mt-1.5" />;
    }
};

const formatActionType = (type: string, feature?: string) => {
    // "Alocação em Massa" é só a inicialização mensal; a varinha de um turno é
    // alocação automática comum. Mesmo action_type, origens diferentes — a
    // distinção vive em details.feature (ver types.ts, UsageFeature).
    if (type === 'AUTO_ALLOCATION') {
        // Log antigo não tem `feature` e podia ser qualquer uma das duas — o
        // rótulo neutro é o único que não inventa origem.
        return feature === UsageFeature.AUTO_ALLOCATION_MONTH ? 'Alocação em Massa' : 'Alocação Automática';
    }

    const map: Record<string, string> = {
        'ALLOCATION': 'Alocação',
        'DEALLOCATION': 'Remoção de Alocação',
        'SHIFT_RELEASE': 'Liberação de Turno',
        'SHIFT_LOCK': 'Bloqueio de Turno',
        'LAYOUT_PASTE': 'Colagem de Layout',
        'RECORD_CREATE': 'Registro Criado',
        'RECORD_UPDATE': 'Registro Atualizado',
        'RECORD_DELETE': 'Registro Excluído'
    };
    return map[type] || type;
};

/** Sufixo com a exceção trabalhista autorizada na alocação (utils/laborCompliance.ts). */
const formatAutorizacao = (d: any): string => {
    const a = d.autorizacaoTrabalhista;
    if (!a) return '';
    const oque = [a.setimoDia && '7º dia consecutivo', a.horasExtras && 'HE acima do limite'].filter(Boolean).join(' e ');
    return oque ? ` ⚠️ ${oque} autorizado por ${a.porNome || 'desconhecido'}.` : '';
};

const formatDetails = (log: any) => {
    const d = log.details || {};
    if (log.action_type === 'ALLOCATION') return formatAlocacao(d) + formatAutorizacao(d);
    return formatOutros(log, d);
};

const formatAlocacao = (d: any): string => {
    // *** FIX: Handle Copy/Paste Method ***
    if (d.method === 'LAYOUT_PASTE') {
        return `📋 Copiou e Colou: Alocou ${d.employeeName || 'Funcionário'} em ${d.stationName || 'Posto'}.`;
    }
    if (d.method === 'DRAG_SWAP') {
        return `↔️ Reposicionou por arraste: ${d.employeeName || 'Funcionário'} em ${d.stationName || 'Posto'}.`;
    }

    const method = d.method === 'AUTO' || d.method === 'AUTO_ALLOCATION' ? 'automaticamente' : 'manualmente';
    const emp = d.employeeName || 'Funcionário';
    const station = d.stationName || 'Posto';
    return `Alocou ${method} ${emp} em ${station}.`;
};

const formatOutros = (log: any, d: any) => {
    if (log.action_type === 'DEALLOCATION') {
        return `Removeu ${d.employeeName || 'Funcionário'} de ${d.stationName || 'Posto'}.`;
    }
    if (log.action_type === 'AUTO_ALLOCATION') {
        // Todo log novo traz `description` (ela já diz se foi mês ou turno);
        // o texto abaixo cobre os antigos, que não diziam.
        if (d.description) return d.description;
        return `Executou alocação automática. ${d.count || 0} alocações criadas.`;
    }
    if (log.action_type === 'SHIFT_RELEASE') {
        return `Passou os reforços para ABERTO.`;
    }
    if (log.action_type === 'SHIFT_LOCK') {
        return `Removeu o status de ABERTO para reforços.`;
    }
    if (log.action_type === 'LAYOUT_PASTE') {
        return `Colou layout do grupo ${d.sourceGroup}. ${d.count || 0} alocações criadas.`;
    }
    if (log.action_type === 'RECORD_CREATE' || log.action_type === 'RECORD_UPDATE' || log.action_type === 'RECORD_DELETE') {
        const typeMap: Record<string, string> = {
            'AUSENCIA': 'AUSÊNCIA',
            'FALTA': 'FALTA',
            'FERIAS': 'FÉRIAS',
            'LICENCA': 'LICENÇA',
            'PHT': 'PHT',
            'PHTT': 'PHTT',
            'REFORCO': 'REFORÇO',
            'TREINAMENTO': 'TREINAMENTO',
            'CONHECIMENTO': 'CONHECIMENTO'
        };
        const friendlyType = typeMap[d.type] || d.type;

        // Use logic from AuditDashboard for nicer formatting
        let actionVerb = 'Registrou';
        if (log.action_type === 'RECORD_CREATE') actionVerb = d.type === 'REFORCO' ? 'Criou' : 'Registrou';
        if (log.action_type === 'RECORD_UPDATE') actionVerb = 'Atualizou';
        if (log.action_type === 'RECORD_DELETE') actionVerb = 'Removeu';

        let msg = `${actionVerb} ${friendlyType}`;
        if (d.value && d.value !== d.type) msg += ` (${d.value})`;

        // Adicionar duração se for REFORCO
        if (d.type === 'REFORCO' && d.duration) {
            msg += ` [${d.duration}h]`;
        }

        if (d.employeeName) msg += ` de ${d.employeeName}`;

        if (d.date) {
            const dateObj = new Date(d.date + 'T00:00:00');
            const dateStr = dateObj.toLocaleDateString('pt-BR');

            if (d.end_date && d.end_date !== d.date) {
                const endDateObj = new Date(d.end_date + 'T00:00:00');
                msg += ` (${dateStr} até ${endDateObj.toLocaleDateString('pt-BR')})`;
            } else {
                msg += ` em ${dateStr}`;
            }
        }
        return msg;
    }

    if (d.description) return d.description;
    return JSON.stringify(d);
};

export default ShiftHistoryModal;
