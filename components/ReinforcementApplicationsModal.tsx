import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Clock, X } from 'lucide-react';
import { Employee, ReinforcementJustification } from '../types';
import { ReinforcementNeed } from '../utils/reinforcementUtils';
import { CandidaturaOrdenada, MotivoInelegibilidade, mensagemParaSupervisao, ordinal } from '../utils/candidaturaReforco';
import { EMOJI_CANDIDATURA } from './ReinforcementApplicationSelfPanel';

/** Uma vaga (data, turno) com os candidatos na ordem em que se candidataram. */
export interface VagaComCandidatos {
    chave: string;
    date: string;
    shiftId: string;
    shiftName: string;
    startTime?: string;
    /** A vaga ainda aberta na simulação; ausente = já preenchida. */
    need?: ReinforcementNeed;
    candidatos: CandidaturaOrdenada[];
}

export interface AvaliacaoCandidato {
    /** Motivo de não poder; `null` = pode. */
    motivo: MotivoInelegibilidade | null;
    /** Horas extras do mês da vaga, antes do reforço. */
    horasMes: number;
    /** Postos que assume (o aberto direto primeiro). */
    postos: string[];
}

/**
 * Regras trabalhistas: para o empregado elas barram a candidatura, mas quem
 * autoriza pode seguir — o fluxo de gravação pergunta e carimba a autorização.
 */
const MOTIVOS_AUTORIZAVEIS = new Set<string>(['setimo_dia', 'intersticio', 'horas_extras']);

interface Props {
    isOpen: boolean;
    onClose: () => void;
    vagas: VagaComCandidatos[];
    employeesById: Map<string, Employee>;
    avaliar: (c: CandidaturaOrdenada, vaga: VagaComCandidatos) => AvaliacaoCandidato;
    justificativas: ReinforcementJustification[];
    justificativaInicial: string;
    limiteHorasExtras: number;
    /** Abre já rolado para esta vaga. */
    chaveEmFoco?: string | null;
    ocupado: boolean;
    /** As vagas ainda não chegaram (busca própria do modal): sem elas tudo pareceria "preenchida". */
    carregando?: boolean;
    onAutorizar: (c: CandidaturaOrdenada, vaga: VagaComCandidatos, justificativaId: string) => void;
    onRecusar: (c: CandidaturaOrdenada, observacao: string) => void;
    onRecusarRestantes: (vaga: VagaComCandidatos) => void;
}

const diaDaSemana = (iso: string) =>
    new Date(iso + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });

/**
 * 🙋🏽 Candidaturas a reforço, do lado da supervisão: por vaga, os candidatos na
 * ordem em que se candidataram, e "Autorizar" em um clique — a justificativa
 * já vem escolhida (a última usada no setor). A gravação é a de sempre
 * (`handleCreateReforcoWithAllocation`), com 7º dia, interstício e HE.
 */
const ReinforcementApplicationsModal: React.FC<Props> = ({
    isOpen, onClose, vagas, employeesById, avaliar, justificativas, justificativaInicial, limiteHorasExtras,
    chaveEmFoco, ocupado, carregando = false, onAutorizar, onRecusar, onRecusarRestantes,
}) => {
    const [justificativaId, setJustificativaId] = useState(justificativaInicial);
    const [recusando, setRecusando] = useState<string | null>(null);
    const [observacao, setObservacao] = useState('');

    useEffect(() => { if (isOpen) setJustificativaId(j => j || justificativaInicial); }, [isOpen, justificativaInicial]);

    useEffect(() => {
        if (!isOpen || !chaveEmFoco) return;
        const t = setTimeout(() => {
            document.getElementById(`vaga-candidatos-${chaveEmFoco}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        }, 50);
        return () => clearTimeout(t);
    }, [isOpen, chaveEmFoco]);

    // A avaliação roda a conta trabalhista por candidato: só com o modal aberto.
    const avaliacoes = useMemo(() => {
        const m = new Map<string, AvaliacaoCandidato>();
        if (!isOpen || carregando) return m;
        vagas.forEach(v => v.candidatos.forEach(c => m.set(c.id, avaliar(c, v))));
        return m;
    }, [isOpen, carregando, vagas, avaliar]);

    if (!isOpen) return null;

    const total = vagas.reduce((s, v) => s + v.candidatos.length, 0);

    return (
        <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-2 sm:p-4" onClick={onClose}>
            <div
                className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col select-text"
                onClick={e => e.stopPropagation()}
                data-testid="modal-candidaturas"
            >
                <div className="flex items-center justify-between p-4 border-b border-slate-200">
                    <h2 className="font-bold text-slate-800 flex items-center gap-2">
                        <span className="text-2xl leading-none">{EMOJI_CANDIDATURA}</span>
                        Candidatos a reforço
                        <span className="text-xs font-bold bg-orange-500 text-white rounded-full px-2 py-0.5">{total}</span>
                    </h2>
                    <button onClick={onClose} className="p-1 rounded hover:bg-slate-100" aria-label="Fechar"><X size={18} /></button>
                </div>

                {justificativas.length > 0 && (
                    <div className="px-4 py-3 border-b border-slate-100 bg-slate-50">
                        <label className="text-xs font-bold text-slate-600 uppercase flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                            Justificativa do reforço
                            <select
                                value={justificativaId}
                                onChange={e => setJustificativaId(e.target.value)}
                                className="border border-slate-300 rounded px-2 py-1 text-sm font-normal normal-case bg-white flex-1"
                            >
                                {justificativas.map(j => <option key={j.id} value={j.id}>{j.reason}</option>)}
                            </select>
                        </label>
                    </div>
                )}

                <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                    {vagas.length === 0 && <p className="text-sm text-slate-500 italic">Nenhuma candidatura pendente.</p>}
                    {vagas.map(v => {
                        const aberta = v.need ? v.need.vacancies : 0;
                        return (
                            <section
                                key={v.chave}
                                id={`vaga-candidatos-${v.chave}`}
                                className={`rounded-lg border p-3 ${chaveEmFoco === v.chave ? 'border-orange-400 ring-2 ring-orange-100' : 'border-slate-200'}`}
                            >
                                <header className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                    <div className="font-bold text-slate-800 text-sm capitalize">
                                        {diaDaSemana(v.date)} · {v.shiftName}
                                        {v.startTime && <span className="ml-2 text-xs font-normal text-slate-500"><Clock size={11} className="inline -mt-0.5" /> {v.startTime}</span>}
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {carregando ? (
                                            <span className="text-xs font-bold rounded px-2 py-0.5 bg-slate-100 text-slate-500">Conferindo vagas…</span>
                                        ) : (
                                            <span className={`text-xs font-bold rounded px-2 py-0.5 ${aberta > 0 ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>
                                                {aberta > 0 ? `${aberta} vaga${aberta > 1 ? 's' : ''} aberta${aberta > 1 ? 's' : ''}` : 'Vaga preenchida'}
                                            </span>
                                        )}
                                        {!carregando && aberta === 0 && (
                                            <button
                                                onClick={() => onRecusarRestantes(v)}
                                                disabled={ocupado}
                                                className="text-xs text-slate-500 hover:text-red-600 underline disabled:opacity-50"
                                            >
                                                Recusar restantes
                                            </button>
                                        )}
                                    </div>
                                </header>
                                <ol className="flex flex-col gap-2">
                                    {v.candidatos.map(c => {
                                        const emp = employeesById.get(c.employeeId);
                                        const av = avaliacoes.get(c.id);
                                        const motivo = av?.motivo ?? null;
                                        const autorizavel = motivo === null || MOTIVOS_AUTORIZAVEIS.has(motivo);
                                        const bloqueado = carregando || aberta === 0 || !autorizavel;
                                        return (
                                            <li key={c.id} className="flex flex-col gap-1.5 rounded border border-slate-100 bg-slate-50/60 p-2" data-testid="candidato">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="w-8 h-8 rounded-full bg-orange-100 text-orange-800 font-bold text-xs flex items-center justify-center shrink-0" title="Ordem de candidatura">
                                                        {ordinal(c.posicao)}
                                                    </span>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="font-semibold text-slate-800 text-sm truncate">{emp?.shortName || emp?.name || 'Empregado'}</div>
                                                        <div className="text-[11px] text-slate-500">
                                                            {new Date(c.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                                            {av && <> · HE no mês: <strong className={av.horasMes >= limiteHorasExtras ? 'text-red-600' : ''}>{av.horasMes}h</strong>/{limiteHorasExtras}h</>}
                                                            {av && av.postos.length > 0 && <> · assume {av.postos.join(', ')}</>}
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-1.5 ml-auto">
                                                        <button
                                                            onClick={() => onAutorizar(c, v, justificativaId)}
                                                            disabled={ocupado || bloqueado}
                                                            className="inline-flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg px-3 py-1.5 disabled:opacity-40"
                                                            data-testid="autorizar-candidato"
                                                        >
                                                            <Check size={13} /> Autorizar
                                                        </button>
                                                        <button
                                                            onClick={() => { setRecusando(recusando === c.id ? null : c.id); setObservacao(''); }}
                                                            disabled={ocupado}
                                                            className="inline-flex items-center gap-1 bg-white border border-slate-300 hover:border-red-300 hover:text-red-600 text-slate-600 text-xs font-bold rounded-lg px-2 py-1.5 disabled:opacity-40"
                                                        >
                                                            <X size={13} /> Recusar
                                                        </button>
                                                    </div>
                                                </div>
                                                {c.observacao && <div className="text-xs text-slate-600 pl-10">“{c.observacao}”</div>}
                                                {motivo && (
                                                    <div className={`text-xs pl-10 flex items-center gap-1 ${autorizavel ? 'text-amber-700' : 'text-red-600'}`}>
                                                        <AlertTriangle size={12} />
                                                        {mensagemParaSupervisao(motivo)}
                                                        {autorizavel && ' Autorizar pede a liberação de quem pode autorizar exceção trabalhista.'}
                                                    </div>
                                                )}
                                                {recusando === c.id && (
                                                    <div className="flex gap-2 pl-10">
                                                        <input
                                                            autoFocus
                                                            type="text"
                                                            maxLength={500}
                                                            value={observacao}
                                                            onChange={e => setObservacao(e.target.value)}
                                                            placeholder="Motivo (opcional, vai para o empregado)"
                                                            className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs"
                                                        />
                                                        <button
                                                            onClick={() => { onRecusar(c, observacao); setRecusando(null); }}
                                                            disabled={ocupado}
                                                            className="bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded px-3 disabled:opacity-40"
                                                        >
                                                            Confirmar
                                                        </button>
                                                    </div>
                                                )}
                                            </li>
                                        );
                                    })}
                                </ol>
                            </section>
                        );
                    })}
                </div>
            </div>
        </div>
    );
};

export default ReinforcementApplicationsModal;
