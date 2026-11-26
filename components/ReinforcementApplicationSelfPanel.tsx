import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Clock, Send, X } from 'lucide-react';
import { Employee, ModoCandidaturaReforco, ReinforcementApplication, UsageFeature } from '../types';
import { ReinforcementNeed } from '../utils/reinforcementUtils';
import {
    ContextoCandidatura, ROTULO_STATUS_CANDIDATURA, VagaParaCandidatura, candidaturaExpirada, candidaturasPorVaga,
    chaveVaga, mensagemDoMotivoCandidatura, ordinal, postosParaRpc, vagasParaCandidatura,
} from '../utils/candidaturaReforco';
import { useReinforcementApplicationMutations, useReinforcementApplications } from '../hooks/useReinforcementApplications';
import { formatDate, getTodayLocal, toLocalISOString } from '../utils/dateUtils';
import { auditService } from '../services/AuditService';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';

export const EMOJI_CANDIDATURA = '🙋🏽';

interface ReinforcementApplicationSelfPanelProps {
    sectorId: string;
    /** O próprio empregado (quem está logado). */
    employee: Employee;
    currentUser: { id: string; name: string };
    /**
     * Vagas abertas e o contexto das regras. Sem elas (Meus Dados), o painel
     * mostra só "Minhas candidaturas" e o atalho para a Lista de Reforços.
     */
    needs?: ReinforcementNeed[];
    contexto?: ContextoCandidatura;
    /** Atalho para a Lista de Reforços (Meus Dados). */
    onIrParaLista?: () => void;
    /** Começa recolhido (Lista de Reforços, para não empurrar as vagas para baixo). */
    recolhidoInicial?: boolean;
    /** Modo do setor: OFF mostra só o histórico, com aviso; TODAS muda o texto da regra. */
    modo?: ModoCandidaturaReforco;
}

const CORES_STATUS: Record<string, string> = {
    PENDENTE: 'bg-blue-50 text-blue-700 border-blue-200',
    AUTORIZADA: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    RECUSADA: 'bg-red-50 text-red-700 border-red-200',
    CANCELADA: 'bg-slate-100 text-slate-500 border-slate-200',
};

const diaDaSemana = (iso: string) =>
    new Date(iso + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });

/**
 * Candidatura a vaga de reforço, do lado do empregado: as vagas a que ele pode
 * se candidatar (regras em `utils/candidaturaReforco.ts`), a posição dele na
 * fila de cada uma e o desfecho das candidaturas recentes.
 */
const ReinforcementApplicationSelfPanel: React.FC<ReinforcementApplicationSelfPanelProps> = ({
    sectorId, employee, currentUser, needs, contexto, onIrParaLista, recolhidoInicial = false, modo = 'ABERTAS',
}) => {
    const toast = useToast();
    const confirm = useConfirm();
    const hoje = getTodayLocal();
    const desde = useMemo(() => {
        const d = new Date(hoje + 'T00:00:00');
        d.setDate(d.getDate() - 7);
        return toLocalISOString(d);
    }, [hoje]);

    const { data: candidaturas = [], isError } = useReinforcementApplications(sectorId, desde);
    const { candidatar, cancelar } = useReinforcementApplicationMutations(sectorId);

    const [aberto, setAberto] = useState(!recolhidoInicial);
    const [verIndisponiveis, setVerIndisponiveis] = useState(false);
    const [observacao, setObservacao] = useState<Record<string, string>>({});

    const filaPorVaga = useMemo(() => candidaturasPorVaga(candidaturas, hoje), [candidaturas, hoje]);
    const minhas = useMemo(
        () => candidaturas
            .filter(c => c.employeeId === employee.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        [candidaturas, employee.id],
    );
    const minhaPendentePorVaga = useMemo(() => {
        const m = new Map<string, ReinforcementApplication>();
        minhas.forEach(c => { if (c.status === 'PENDENTE' && !candidaturaExpirada(c, hoje)) m.set(chaveVaga(c.date, c.shiftId), c); });
        return m;
    }, [minhas, hoje]);

    // A conta trabalhista roda uma vez por vaga: com o painel recolhido não há
    // por que pagá-la.
    const vagas = useMemo<VagaParaCandidatura[]>(
        () => (aberto && needs && contexto ? vagasParaCandidatura(employee, needs, contexto) : []),
        [aberto, needs, contexto, employee],
    );
    const elegiveis = vagas.filter(v => v.motivo === null || minhaPendentePorVaga.has(v.chave));
    // Vaga ainda não liberada não é candidatura que falhou: é vaga que ainda não
    // abriu. Listá-la como "não pode entrar" enchia a lista de dezenas de linhas.
    const indisponiveis = vagas.filter(v => v.motivo !== null && v.motivo !== 'vaga_nao_liberada' && !minhaPendentePorVaga.has(v.chave));

    const posicaoDe = (c: ReinforcementApplication) =>
        filaPorVaga.get(chaveVaga(c.date, c.shiftId))?.find(x => x.id === c.id)?.posicao;

    const nomeTurno = (shiftId: string) =>
        contexto?.shifts.find(s => s.id === shiftId)?.name || needs?.find(n => n.shift.id === shiftId)?.shift.name || shiftId;

    const enviar = async (v: VagaParaCandidatura) => {
        try {
            await candidatar.mutateAsync({
                date: v.need.date,
                shiftId: v.need.shift.id,
                postos: postosParaRpc(employee, v.need),
                observacao: observacao[v.chave]?.trim() || undefined,
            });
            const fila = (filaPorVaga.get(v.chave)?.length || 0) + 1;
            toast.success(`Candidatura enviada. Você é o ${ordinal(fila)} candidato; a supervisão decide na Escala Diária.`);
            auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
                feature: UsageFeature.REINFORCEMENT_APPLICATION, acao: 'candidatar',
            });
            setObservacao(o => ({ ...o, [v.chave]: '' }));
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível enviar a candidatura.');
        }
    };

    const desistir = async (c: ReinforcementApplication) => {
        const ok = await confirm({
            title: 'Cancelar candidatura',
            message: `Cancelar sua candidatura ao ${nomeTurno(c.shiftId)} de ${formatDate(c.date)}? Se mudar de ideia, você volta para o fim da fila.`,
            confirmLabel: 'Cancelar candidatura',
            cancelLabel: 'Manter',
            isDanger: true,
        });
        if (!ok) return;
        try {
            await cancelar.mutateAsync(c.id);
            toast.success('Candidatura cancelada.');
            auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
                feature: UsageFeature.REINFORCEMENT_APPLICATION, acao: 'cancelar',
            });
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível cancelar.');
        }
    };

    const ocupado = candidatar.isPending || cancelar.isPending;

    const linhaVaga = (v: VagaParaCandidatura) => {
        const minha = minhaPendentePorVaga.get(v.chave);
        const fila = filaPorVaga.get(v.chave)?.length || 0;
        const posicao = minha ? posicaoDe(minha) : undefined;
        return (
            <li key={v.chave} className="rounded-lg border border-orange-200 bg-white p-3 flex flex-col gap-2" data-testid="vaga-candidatura">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                        <div className="font-bold text-slate-800 text-sm capitalize">
                            {diaDaSemana(v.need.date)} · {v.need.shift.name}
                            <span className="ml-2 text-xs font-normal text-slate-500">
                                <Clock size={11} className="inline -mt-0.5" /> {v.need.shift.startTime}
                            </span>
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                            {v.need.vacancies} vaga{v.need.vacancies > 1 ? 's' : ''}
                            {v.postos.length > 0 && <> · você assume: <strong>{v.postos.map(p => p.stationName).join(', ')}</strong></>}
                        </div>
                        {fila > 0 && (
                            <div className="text-[11px] text-orange-700 mt-0.5">
                                {EMOJI_CANDIDATURA} {fila} candidato{fila > 1 ? 's' : ''} até agora
                            </div>
                        )}
                    </div>
                    {minha ? (
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded px-2 py-1">
                                {EMOJI_CANDIDATURA} Você é o {ordinal(posicao || 1)}
                            </span>
                            <button
                                onClick={() => desistir(minha)}
                                disabled={ocupado}
                                className="text-xs text-slate-500 hover:text-red-600 underline disabled:opacity-50"
                            >
                                Cancelar
                            </button>
                        </div>
                    ) : (
                        <button
                            onClick={() => enviar(v)}
                            disabled={ocupado}
                            className="inline-flex items-center gap-1.5 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-lg px-3 py-2 disabled:opacity-50"
                        >
                            <Send size={13} /> Me candidatar
                        </button>
                    )}
                </div>
                {!minha && (
                    <input
                        type="text"
                        maxLength={500}
                        value={observacao[v.chave] || ''}
                        onChange={e => setObservacao(o => ({ ...o, [v.chave]: e.target.value }))}
                        placeholder="Observação para a supervisão (opcional)"
                        className="w-full border border-slate-200 rounded px-2 py-1 text-xs"
                    />
                )}
            </li>
        );
    };

    return (
        <div className="rounded-xl border border-orange-200 bg-orange-50/60 p-3 sm:p-4 flex flex-col gap-3 select-text" data-testid="painel-candidatura">
            <button
                onClick={() => setAberto(a => !a)}
                className="flex items-center justify-between gap-2 text-left w-full"
            >
                <h3 className="font-bold text-orange-900 flex items-center gap-2">
                    <span className="text-xl leading-none">{EMOJI_CANDIDATURA}</span>
                    Candidatura a reforço
                    {aberto && needs && <span className="text-xs font-bold bg-orange-500 text-white rounded-full px-2 py-0.5">{elegiveis.length}</span>}
                    {minhaPendentePorVaga.size > 0 && (
                        <span className="text-xs font-bold bg-blue-600 text-white rounded-full px-2 py-0.5" title="Candidaturas aguardando a supervisão">
                            {minhaPendentePorVaga.size} pendente{minhaPendentePorVaga.size > 1 ? 's' : ''}
                        </span>
                    )}
                </h3>
                {aberto ? <ChevronDown size={18} className="text-orange-700" /> : <ChevronRight size={18} className="text-orange-700" />}
            </button>

            {aberto && (
                <>
                    {isError && (
                        <p className="text-xs text-red-600">Candidaturas indisponíveis no momento.</p>
                    )}

                    {modo === 'OFF' && (
                        <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded px-2 py-1.5">
                            A candidatura a reforço está desligada neste setor. Abaixo, só o histórico das suas candidaturas.
                        </p>
                    )}

                    {modo !== 'OFF' && needs && contexto && (
                        <>
                            <p className="text-xs text-orange-900/80">
                                Só aparecem as vagas que você pode assumir: conhecimento num posto útil (e VS onde o posto exige),
                                {modo === 'TODAS' ? ' vaga liberada, ou do seu grupo prioritário antes da liberação,' : ' vaga já liberada para reforço,'} sem ausência, sem 7º dia seguido, com 11h de descanso e dentro
                                do limite de horas extras. A supervisão vê os candidatos na ordem em que se candidataram.
                            </p>
                            {elegiveis.length === 0 ? (
                                <p className="text-sm text-slate-500 italic">Nenhuma vaga aberta para você agora.</p>
                            ) : (
                                <ul className="flex flex-col gap-2">{elegiveis.map(linhaVaga)}</ul>
                            )}
                            {indisponiveis.length > 0 && (
                                <div>
                                    <button
                                        onClick={() => setVerIndisponiveis(v => !v)}
                                        className="text-xs text-slate-500 hover:text-slate-700 flex items-center gap-1"
                                    >
                                        {verIndisponiveis ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                        Vagas em que você não pode entrar ({indisponiveis.length})
                                    </button>
                                    {verIndisponiveis && (
                                        <ul className="mt-2 flex flex-col gap-1">
                                            {indisponiveis.map(v => (
                                                <li key={v.chave} className="text-xs text-slate-500 flex flex-wrap gap-x-2 capitalize-first">
                                                    <span className="font-semibold text-slate-600 capitalize">{diaDaSemana(v.need.date)} · {v.need.shift.name}</span>
                                                    <span>— {mensagemDoMotivoCandidatura(v.motivo || undefined)}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                            )}
                        </>
                    )}

                    {onIrParaLista && modo !== 'OFF' && (
                        <button
                            onClick={onIrParaLista}
                            className="self-start inline-flex items-center gap-1.5 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-lg px-3 py-2"
                        >
                            {EMOJI_CANDIDATURA} Ver vagas abertas na Lista de Reforços
                        </button>
                    )}

                    <div>
                        <h4 className="text-xs font-bold uppercase text-slate-500 mb-1">Minhas candidaturas</h4>
                        {minhas.length === 0 ? (
                            <p className="text-xs text-slate-400 italic">Nenhuma candidatura recente.</p>
                        ) : (
                            <ul className="flex flex-col gap-1.5">
                                {minhas.map(c => {
                                    const expirada = candidaturaExpirada(c, hoje);
                                    const pos = c.status === 'PENDENTE' && !expirada ? posicaoDe(c) : undefined;
                                    return (
                                        <li key={c.id} className="bg-white rounded border border-slate-200 px-2 py-1.5 text-xs flex flex-col gap-0.5">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="font-semibold text-slate-700 capitalize">{diaDaSemana(c.date)} · {nomeTurno(c.shiftId)}</span>
                                                <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded border ${expirada ? CORES_STATUS.CANCELADA : CORES_STATUS[c.status]}`}>
                                                    {expirada ? 'Expirada' : ROTULO_STATUS_CANDIDATURA[c.status]}
                                                </span>
                                                {pos && <span className="text-blue-700 font-bold">{ordinal(pos)} da fila</span>}
                                                {c.status === 'PENDENTE' && !expirada && (
                                                    <button onClick={() => desistir(c)} disabled={ocupado} className="ml-auto text-slate-400 hover:text-red-600" title="Cancelar candidatura">
                                                        <X size={14} />
                                                    </button>
                                                )}
                                            </div>
                                            {c.decididoPorNome && (
                                                <div className="text-slate-500">
                                                    {c.status === 'AUTORIZADA' ? 'Autorizada' : 'Decidida'} por {c.decididoPorNome}
                                                    {c.decididoEm ? ` em ${new Date(c.decididoEm).toLocaleString('pt-BR')}` : ''}
                                                    {c.observacaoDecisao ? ` — ${c.observacaoDecisao}` : ''}
                                                </div>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </>
            )}
        </div>
    );
};

export default ReinforcementApplicationSelfPanel;
