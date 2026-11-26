import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Check, Clock, Send, X } from 'lucide-react';
import { Employee, GeneralSettings, ShiftConfig, ShiftCycle, ShiftSwapRequest, UsageFeature, WorkStationWithConfig } from '../types';
import { useEmpregadosComConta, useMinhasAlocacoesFuturas, useShiftSwapMutations, useShiftSwapRequests } from '../hooks/useShiftSwapRequests';
import { candidatosPermuta, isExpirado, isPendente, ROTULO_STATUS, turnosPermutaveis } from '../utils/shiftSwapUtils';
import { formatDate, getTodayLocal, toLocalISOString } from '../utils/dateUtils';
import { slugify } from '../utils/stringUtils';
import { View, VIEW_SLUGS } from '../utils/viewSlugs';
import { pushService } from '../services/PushService';
import { auditService } from '../services/AuditService';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';

interface ShiftSwapSelfPanelProps {
    sectorId: string;
    sectorName?: string;
    /** O próprio empregado (quem está logado). */
    employee: Employee;
    employees: Employee[];
    workStations: WorkStationWithConfig[];
    shifts: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    generalSettings: GeneralSettings;
    currentUser: { id: string; name: string };
    extraHolidays?: { day: number; month: number; name: string }[];
}

const CORES_STATUS: Record<string, string> = {
    AGUARDANDO_COLEGA: 'bg-amber-50 text-amber-700 border-amber-200',
    AGUARDANDO_APROVACAO: 'bg-blue-50 text-blue-700 border-blue-200',
    APROVADA: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    RECUSADA_COLEGA: 'bg-red-50 text-red-700 border-red-200',
    RECUSADA_SUPERVISAO: 'bg-red-50 text-red-700 border-red-200',
    CANCELADA: 'bg-slate-100 text-slate-500 border-slate-200',
};

/**
 * Aba "Permutas" de Meus Dados: o empregado pede, o colega aceita, e o pedido
 * segue para a supervisão, que grava a permuta pela Escala Diária.
 */
const ShiftSwapSelfPanel: React.FC<ShiftSwapSelfPanelProps> = ({
    sectorId, sectorName, employee, employees, workStations, shifts, shiftCycles, generalSettings, currentUser, extraHolidays,
}) => {
    const toast = useToast();
    const confirm = useConfirm();

    const hoje = getTodayLocal();
    // Mesmo limite que handleCreatePermuta aplica ao gravar.
    const ultimoDia = useMemo(() => {
        const d = new Date(hoje + 'T00:00:00');
        d.setDate(d.getDate() + (generalSettings.max_days_future_reinforcement || 30));
        return toLocalISOString(d);
    }, [hoje, generalSettings.max_days_future_reinforcement]);
    // Uma semana para trás: o bastante para ver o desfecho do que acabou de passar.
    const desde = useMemo(() => {
        const d = new Date(hoje + 'T00:00:00');
        d.setDate(d.getDate() - 7);
        return toLocalISOString(d);
    }, [hoje]);

    const { data: pedidos = [], isLoading } = useShiftSwapRequests(sectorId, desde);
    const { data: minhasAlocacoes = [] } = useMinhasAlocacoesFuturas(sectorId, employee.id, hoje, ultimoDia);
    const { data: comConta } = useEmpregadosComConta(sectorId);
    const { solicitar, responder, cancelar } = useShiftSwapMutations(sectorId);

    const [turnoEscolhido, setTurnoEscolhido] = useState('');
    const [colegaEscolhido, setColegaEscolhido] = useState('');
    const [motivo, setMotivo] = useState('');

    const empregadoPorId = useMemo(() => new Map(employees.map(e => [e.id, e])), [employees]);
    const nome = (id: string) => { const e = empregadoPorId.get(id); return e ? (e.shortName || e.name) : '—'; };
    const nomeTurno = (id: string) => shifts.find(s => s.id === id)?.name || id;
    const nomePosto = (id: string) => workStations.find(s => s.id === id)?.name || '—';

    const turnos = useMemo(
        () => turnosPermutaveis(minhasAlocacoes, employee.id, workStations, pedidos, hoje, ultimoDia),
        [minhasAlocacoes, employee.id, workStations, pedidos, hoje, ultimoDia],
    );
    const turno = turnos.find(t => t.id === turnoEscolhido);

    const candidatos = useMemo(() => {
        if (!turno) return [];
        const posto = workStations.find(s => s.id === turno.stationId);
        return candidatosPermuta({
            employees, origemEmployeeId: employee.id, date: turno.date, shiftId: turno.shiftId,
            stationName: posto?.name || '',
            postoSemTreinamento: !!posto && (posto.trainingDurationHours ?? 0) === 0,
            comConta,
            shiftCycles, shifts, extraHolidays,
        });
    }, [comConta, turno, employees, employee.id, shiftCycles, shifts, extraHolidays, workStations]);

    const paraMim = pedidos.filter(p => p.substitutoEmployeeId === employee.id);
    const meus = pedidos.filter(p => p.origemEmployeeId === employee.id);

    const urlMeusDados = sectorName ? `/${slugify(sectorName)}/${VIEW_SLUGS[View.MY_PROFILE]}` : undefined;
    const descreverTurno = (p: Pick<ShiftSwapRequest, 'date' | 'shiftId' | 'stationId'>) =>
        `${nomeTurno(p.shiftId)} de ${formatDate(p.date)} (${nomePosto(p.stationId)})`;

    const enviar = async () => {
        if (!turno || !colegaEscolhido) return;
        try {
            await solicitar.mutateAsync({
                date: turno.date, shiftId: turno.shiftId, stationId: turno.stationId,
                substitutoEmployeeId: colegaEscolhido, motivo: motivo.trim() || undefined,
            });
            toast.success('Pedido enviado. Agora o colega precisa aceitar.');
            pushService.send({
                sectorId,
                employeeIds: [colegaEscolhido],
                title: '🔄 Pedido de permuta',
                body: `${nome(employee.id)} pede que você assuma o turno ${descreverTurno(turno)}.`,
                url: urlMeusDados,
                tag: `permuta-${turno.date}-${turno.shiftId}-${employee.id}`,
                eventType: 'SHIFT_SWAP_REQUEST',
            });
            auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
                feature: UsageFeature.SHIFT_SWAP_REQUEST,
            });
            setTurnoEscolhido(''); setColegaEscolhido(''); setMotivo('');
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível enviar o pedido.');
        }
    };

    const responderPedido = async (p: ShiftSwapRequest, aceitar: boolean) => {
        if (!aceitar) {
            const ok = await confirm({
                title: 'Recusar permuta',
                message: `Recusar assumir o turno ${descreverTurno(p)} no lugar de ${nome(p.origemEmployeeId)}?`,
                confirmLabel: 'Recusar', isDanger: true,
            });
            if (!ok) return;
        }
        try {
            await responder.mutateAsync({ id: p.id, aceitar });
            toast.success(aceitar ? 'Aceito. O pedido seguiu para a supervisão.' : 'Pedido recusado.');
            pushService.send({
                sectorId,
                employeeIds: [p.origemEmployeeId],
                title: aceitar ? '✅ Permuta aceita pelo colega' : '❌ Permuta recusada',
                body: aceitar
                    ? `${nome(employee.id)} aceitou assumir ${descreverTurno(p)}. Agora falta a supervisão aprovar.`
                    : `${nome(employee.id)} não pode assumir ${descreverTurno(p)}.`,
                url: urlMeusDados,
                tag: `permuta-${p.id}`,
                eventType: 'SHIFT_SWAP_RESPONSE',
            });
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível responder.');
        }
    };

    const cancelarPedido = async (p: ShiftSwapRequest) => {
        const ok = await confirm({
            title: 'Cancelar pedido',
            message: `Cancelar o pedido de permuta do turno ${descreverTurno(p)}?`,
            confirmLabel: 'Cancelar pedido', cancelLabel: 'Voltar', isDanger: true,
        });
        if (!ok) return;
        try {
            await cancelar.mutateAsync(p.id);
            toast.success('Pedido cancelado.');
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível cancelar.');
        }
    };

    const selo = (p: ShiftSwapRequest) => {
        const expirado = isExpirado(p, hoje);
        return (
            <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded border ${expirado ? CORES_STATUS.CANCELADA : CORES_STATUS[p.status]}`}>
                {expirado ? 'Expirado' : ROTULO_STATUS[p.status]}
            </span>
        );
    };

    const detalhes = (p: ShiftSwapRequest) => (
        <>
            {p.motivo && <div className="text-xs text-slate-500 mt-1">Motivo: {p.motivo}</div>}
            {p.decididoPorNome && (
                <div className="text-xs text-slate-500 mt-1">
                    Decidido por {p.decididoPorNome}{p.decididoEm ? ` em ${new Date(p.decididoEm).toLocaleString('pt-BR')}` : ''}
                    {p.observacaoDecisao ? ` — ${p.observacaoDecisao}` : ''}
                </div>
            )}
        </>
    );

    const ocupado = solicitar.isPending || responder.isPending || cancelar.isPending;

    return (
        <div className="flex flex-col gap-6 bg-white p-6 h-full overflow-y-auto select-text">
            <div className="bg-cyan-50 p-4 rounded-lg border border-cyan-200">
                <h3 className="text-cyan-900 font-bold mb-1 flex items-center gap-2">
                    <ArrowLeftRight size={20} /> Pedir permuta
                </h3>
                <p className="text-sm text-cyan-800 mb-4">
                    Escolha um turno em que você está escalado e o colega que vai assumir (só aparecem colegas com
                    conta no app, porque são eles que conseguem aceitar). O colega recebe o pedido
                    para aceitar, e depois a supervisão aprova na Escala Diária — só aí a troca entra na escala.
                </p>

                {turnos.length === 0 ? (
                    <p className="text-sm text-slate-500 italic">
                        Nenhum turno disponível para troca até {formatDate(ultimoDia)}.
                    </p>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <label className="text-xs font-bold text-slate-600 uppercase">
                            Turno
                            <select
                                value={turnoEscolhido}
                                onChange={e => { setTurnoEscolhido(e.target.value); setColegaEscolhido(''); }}
                                className="mt-1 w-full border border-slate-300 rounded p-2 text-sm font-normal normal-case bg-white"
                            >
                                <option value="">Selecione…</option>
                                {turnos.map(t => (
                                    <option key={t.id} value={t.id}>{descreverTurno(t)}</option>
                                ))}
                            </select>
                        </label>
                        <label className="text-xs font-bold text-slate-600 uppercase">
                            Colega que assume
                            <select
                                value={colegaEscolhido}
                                onChange={e => setColegaEscolhido(e.target.value)}
                                disabled={!turno}
                                className="mt-1 w-full border border-slate-300 rounded p-2 text-sm font-normal normal-case bg-white disabled:bg-slate-100"
                            >
                                <option value="">{turno && candidatos.length === 0 ? 'Nenhum colega disponível' : 'Selecione…'}</option>
                                {candidatos.map(c => (
                                    <option key={c.emp.id} value={c.emp.id}>
                                        {c.emp.shortName || c.emp.name} — grupo {c.grupo}{c.conhecePosto ? ' (sabe o posto)' : ' (sem conhecimento do posto)'}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="text-xs font-bold text-slate-600 uppercase md:col-span-2">
                            Motivo (opcional)
                            <textarea
                                value={motivo}
                                onChange={e => setMotivo(e.target.value.slice(0, 500))}
                                rows={2}
                                className="mt-1 w-full border border-slate-300 rounded p-2 text-sm font-normal normal-case"
                            />
                        </label>
                        <div className="md:col-span-2 flex justify-end">
                            <button
                                onClick={enviar}
                                disabled={!turno || !colegaEscolhido || ocupado}
                                className="px-4 py-2 bg-cyan-600 hover:bg-cyan-700 text-white text-sm font-bold rounded flex items-center gap-2 disabled:bg-slate-400"
                            >
                                <Send size={16} /> Enviar pedido
                            </button>
                        </div>
                    </div>
                )}
            </div>

            <section>
                <h3 className="font-bold text-slate-700 mb-2">Pedidos para você</h3>
                {isLoading ? <p className="text-sm text-slate-400">Carregando…</p> : paraMim.length === 0 ? (
                    <p className="text-sm text-slate-400 italic">Nenhum pedido.</p>
                ) : (
                    <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                        {paraMim.map(p => (
                            <li key={p.id} className="p-3 flex flex-col md:flex-row md:items-center justify-between gap-2">
                                <div>
                                    <div className="text-sm text-slate-800">
                                        <strong>{nome(p.origemEmployeeId)}</strong> pede que você assuma {descreverTurno(p)}
                                    </div>
                                    <div className="mt-1">{selo(p)}</div>
                                    {detalhes(p)}
                                </div>
                                {p.status === 'AGUARDANDO_COLEGA' && !isExpirado(p, hoje) && (
                                    <div className="flex gap-2 shrink-0">
                                        <button onClick={() => responderPedido(p, true)} disabled={ocupado}
                                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded flex items-center gap-1 disabled:bg-slate-400">
                                            <Check size={14} /> Aceitar
                                        </button>
                                        <button onClick={() => responderPedido(p, false)} disabled={ocupado}
                                            className="px-3 py-1.5 bg-white border border-red-300 text-red-600 hover:bg-red-50 text-xs font-bold rounded flex items-center gap-1 disabled:opacity-50">
                                            <X size={14} /> Recusar
                                        </button>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            <section>
                <h3 className="font-bold text-slate-700 mb-2">Seus pedidos</h3>
                {isLoading ? <p className="text-sm text-slate-400">Carregando…</p> : meus.length === 0 ? (
                    <p className="text-sm text-slate-400 italic">Nenhum pedido.</p>
                ) : (
                    <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                        {meus.map(p => (
                            <li key={p.id} className="p-3 flex flex-col md:flex-row md:items-center justify-between gap-2">
                                <div>
                                    <div className="text-sm text-slate-800">
                                        {descreverTurno(p)} → <strong>{nome(p.substitutoEmployeeId)}</strong>
                                    </div>
                                    <div className="mt-1 flex items-center gap-2">
                                        {selo(p)}
                                        {p.status === 'AGUARDANDO_APROVACAO' && (
                                            <span className="text-[11px] text-slate-500 flex items-center gap-1"><Clock size={12} /> colega aceitou</span>
                                        )}
                                    </div>
                                    {detalhes(p)}
                                </div>
                                {isPendente(p.status) && !isExpirado(p, hoje) && (
                                    <button onClick={() => cancelarPedido(p)} disabled={ocupado}
                                        className="px-3 py-1.5 bg-white border border-slate-300 text-slate-600 hover:bg-slate-50 text-xs font-bold rounded shrink-0 disabled:opacity-50">
                                        Cancelar pedido
                                    </button>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </div>
    );
};

export default ShiftSwapSelfPanel;
