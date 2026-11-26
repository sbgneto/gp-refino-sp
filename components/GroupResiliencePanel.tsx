import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, ArrowRight, Award, CheckCircle2, FlaskConical, GraduationCap, Lightbulb, Loader2, Undo2, X } from 'lucide-react';
import { avaliarMudancaDeGrupo, avaliarTreinamento } from '../utils/groupResilience';
import type { MembroResiliencia, PontuacaoGrupo, PostoResiliencia, ResilienciaGrupo, SugestaoDeGrupo, SugestaoDeProficiencia, SugestaoDeTreinamento } from '../utils/groupResilience';

export interface ProficienciaProps {
    ligadas: boolean;
    /** `voDesde`: YYYY-MM-DD em que a pessoa passou a VO no posto, quando se sabe. */
    lista: (SugestaoDeProficiencia & { voDesde?: string })[] | null;
    onLigar: () => void;
    /** YYYY-MM-DD, para calcular há quanto tempo é VO. */
    hoje: string;
    /** Passagens a VS simuladas no Draft (avaliação fictícia). */
    simulados?: SimuladoItem[];
    onSimular?: (t: SugestaoDeProficiencia) => void;
    onRemoverSimulado?: (employeeId: string, stationId: string) => void;
    onLimparSimulados?: () => void;
}

interface SimuladoItem { employeeId: string; stationId: string; nome: string; posto: string }

/** Faixa "Simulados no Draft" com desfazer um a um ou todos. */
const SimuladosNoDraft: React.FC<{
    itens?: SimuladoItem[];
    icone: string;
    rotulo: (t: SimuladoItem) => string;
    onRemover?: (employeeId: string, stationId: string) => void;
    onLimpar?: () => void;
    cor: string;
}> = ({ itens, icone, rotulo, onRemover, onLimpar, cor }) => {
    if (!itens || itens.length === 0) return null;
    return (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="font-bold text-slate-500 uppercase text-[10px]" title="Valem só dentro do Draft; nada é gravado no histórico">
                Simulados no Draft:
            </span>
            {itens.map(t => (
                <span key={`${t.employeeId}|${t.stationId}`} className={`flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full border ${cor}`}>
                    {icone} {rotulo(t)}
                    {onRemover && (
                        <button
                            onClick={() => onRemover(t.employeeId, t.stationId)}
                            className="p-0.5 rounded-full opacity-60 hover:opacity-100 hover:text-red-600 hover:bg-red-50"
                            title="Desfazer esta simulação"
                            aria-label={`Desfazer simulação de ${t.nome} em ${t.posto}`}
                        >
                            <X size={11} />
                        </button>
                    )}
                </span>
            ))}
            {onLimpar && itens.length > 1 && (
                <button onClick={onLimpar} className="text-[11px] font-semibold text-slate-500 hover:text-red-600 hover:underline">
                    Desfazer todos
                </button>
            )}
        </div>
    );
};

export interface TreinamentosProps {
    ligadas: boolean;
    lista: (SugestaoDeTreinamento & { emTreinamento: boolean; horas?: number })[] | null;
    onLigar: () => void;
    /** Treinamentos simulados no Draft (conhecimento fictício). */
    simulados?: SimuladoItem[];
    onSimular?: (t: SugestaoDeTreinamento) => void;
    onRemoverSimulado?: (employeeId: string, stationId: string) => void;
    onLimparSimulados?: () => void;
}

export interface SugestoesProps {
    ligadas: boolean;
    calculando: boolean;
    lista: SugestaoDeGrupo[] | null;
    /** Descrição das sugestões aplicadas, da mais antiga para a mais recente. */
    aplicadas: string[];
    onLigar: () => void;
    onAplicar: (s: SugestaoDeGrupo) => void;
    onDesfazer: () => void;
}

interface GroupResiliencePanelProps {
    groups: { code: string; hex: string }[];
    analises: Record<string, ResilienciaGrupo>;
    /** Regra do experiente (a chave mora na barra superior do Draft). */
    exigirExperiente: boolean;
    sugestoes?: SugestoesProps;
    treinamentos?: TreinamentosProps;
    proficiencia?: ProficienciaProps;
    simulacaoLivre?: SimulacaoLivreProps;
}

export interface SimulacaoLivreProps {
    postos: PostoResiliencia[];
    grupos: { code: string; membros: MembroResiliencia[] }[];
    onSimularTreinamento: (t: SugestaoDeTreinamento) => void;
    onAplicarMudanca: (s: SugestaoDeGrupo) => void;
}

/** Faixa de força pela porcentagem de ausências absorvidas. */
const faixa = (pct: number) =>
    pct >= 90 ? { rotulo: 'Forte', barra: 'bg-emerald-500', texto: 'text-emerald-700', Icone: CheckCircle2 }
        : pct >= 70 ? { rotulo: 'Atenção', barra: 'bg-amber-500', texto: 'text-amber-700', Icone: AlertTriangle }
            : { rotulo: 'Frágil', barra: 'bg-red-500', texto: 'text-red-700', Icone: AlertTriangle };

const pctDe = (a: number, t: number) => (t === 0 ? 100 : Math.round((a / t) * 100));

const vagasTexto = (n: number) => (n === 1 ? '1 vaga fica sem cobertura' : `${n} vagas ficam sem cobertura`);
const postosTexto = (postos: string[]) =>
    postos.length === 1 ? `em ${postos[0]}` : `em um destes: ${postos.join(', ')}`;

const Medidor: React.FC<{ titulo: string; absorvidas: number; total: number }> = ({ titulo, absorvidas, total }) => {
    const pct = pctDe(absorvidas, total);
    const f = faixa(pct);
    return (
        <div>
            <div className="flex items-baseline justify-between text-[10px]">
                <span className="font-bold text-slate-500 uppercase">{titulo}</span>
                <span className={`font-bold ${f.texto}`}>{pct}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mt-0.5">
                <div className={`h-full rounded-full ${f.barra}`} style={{ width: `${pct}%` }} />
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">{absorvidas} de {total} absorvidas</div>
        </div>
    );
};

/** Escala de um só tom para "vagas sem cobertura": 0 neutro, 1, 2, 3+. */
const CELULA_PAR = ['bg-slate-100', 'bg-red-200', 'bg-red-400', 'bg-red-600'];
const corDoImpacto = (d: number) => CELULA_PAR[Math.min(d, 3)];

const fmt = (v: number) => `${Math.round(v)}%`;

/** Cor do anel pela mesma faixa dos cartões (Forte ≥ 90, Atenção ≥ 70, Frágil). */
const corDaFaixa = (pct: number) => (pct >= 90 ? '#10b981' : pct >= 70 ? '#f59e0b' : '#ef4444');

/**
 * Rosquinha de percentual (0–100) para o cabeçalho do Draft: o anel enche até
 * o valor, na cor da faixa; o número fica no meio e o rótulo embaixo.
 */
export const RosquinhaDeForca: React.FC<{ valor: number; rotulo: string; destaque?: boolean }> = ({ valor, rotulo, destaque }) => {
    const tamanho = destaque ? 44 : 38;
    const traco = destaque ? 5 : 4;
    const r = (tamanho - traco) / 2;
    const circ = 2 * Math.PI * r;
    const v = Math.max(0, Math.min(100, valor));
    return (
        <span className="flex flex-col items-center" aria-label={`${rotulo}: ${Math.round(v)}%`}>
            <span className="relative" style={{ width: tamanho, height: tamanho }}>
                <svg width={tamanho} height={tamanho} className="-rotate-90" aria-hidden="true">
                    <circle cx={tamanho / 2} cy={tamanho / 2} r={r} fill="none" stroke="#e2e8f0" strokeWidth={traco} />
                    <circle
                        cx={tamanho / 2} cy={tamanho / 2} r={r} fill="none"
                        stroke={corDaFaixa(Math.round(v))} strokeWidth={traco} strokeLinecap="round"
                        strokeDasharray={`${(v / 100) * circ} ${circ}`}
                        style={{ transition: 'stroke-dasharray 300ms ease' }}
                    />
                </svg>
                <span className={`absolute inset-0 flex items-center justify-center font-bold tabular-nums text-slate-700 ${destaque ? 'text-[11px]' : 'text-[10px]'}`}>
                    {Math.round(v)}%
                </span>
            </span>
            <span className={`text-[9px] leading-tight mt-0.5 ${destaque ? 'font-bold text-slate-700' : 'text-slate-500'}`}>{rotulo}</span>
        </span>
    );
};

/** "56% → 75%" com a seta colorida pelo sentido. */
const Variacao: React.FC<{ antes: number; depois: number }> = ({ antes, depois }) => {
    const d = Math.round(depois) - Math.round(antes);
    return (
        <span className="tabular-nums whitespace-nowrap">
            {fmt(antes)} → <b className={d > 0 ? 'text-emerald-700' : d < 0 ? 'text-red-700' : 'text-slate-700'}>{fmt(depois)}</b>
        </span>
    );
};

const LinhaDoGrupo: React.FC<{ code: string; hex: string; antes: PontuacaoGrupo; depois: PontuacaoGrupo }> = ({ code, hex, antes, depois }) => (
    <div className="flex items-center gap-2 text-[11px] text-slate-600">
        <span className="flex items-center gap-1 font-bold text-slate-700 w-10">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: hex }} />{code}
        </span>
        <span>falta de 1: <Variacao antes={antes.pct1} depois={depois.pct1} /></span>
        <span className="text-slate-300">·</span>
        <span>falta de 2: <Variacao antes={antes.pct2} depois={depois.pct2} /></span>
    </div>
);

const PainelDeSugestoes: React.FC<{ sugestoes: SugestoesProps; groups: { code: string; hex: string }[] }> = ({ sugestoes, groups }) => {
    const hex = (code: string) => groups.find(g => g.code === code)?.hex ?? '#94a3b8';
    const ultima = sugestoes.aplicadas[sugestoes.aplicadas.length - 1];
    return (
        <div className="border-t border-slate-200 pt-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                    <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                        <Lightbulb size={15} className="text-amber-500" />
                        Sugestões de mudança de grupo
                    </h4>
                    <p className="text-[11px] text-slate-500 max-w-3xl">
                        Trocas entre grupos (e, quando um grupo tem 2+ pessoas a mais, a passagem de uma pessoa) que aumentam a soma de
                        "falta de 1" e "falta de 2" dos dois grupos, sem nenhum deles perder vaga coberta. Aplicar só mexe no Draft; dá para desfazer.
                    </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    {ultima && (
                        <button
                            onClick={sugestoes.onDesfazer}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            title={`Volta o Draft para antes de: ${ultima}. Alterações feitas à mão depois disso também são desfeitas.`}
                        >
                            <Undo2 size={13} /> Desfazer última
                        </button>
                    )}
                    <button
                        onClick={sugestoes.onLigar}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${sugestoes.ligadas ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-amber-500 text-white hover:bg-amber-600'}`}
                    >
                        {sugestoes.ligadas ? 'Ocultar sugestões' : 'Buscar sugestões'}
                    </button>
                </div>
            </div>

            {sugestoes.aplicadas.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-bold text-slate-500 uppercase text-[10px]">Aplicadas:</span>
                    {sugestoes.aplicadas.map((d, k) => (
                        <span key={k} className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800">{d}</span>
                    ))}
                </div>
            )}

            {sugestoes.ligadas && (
                <div className="mt-3">
                    {sugestoes.calculando || !sugestoes.lista ? (
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                            <Loader2 size={14} className="animate-spin" /> Calculando todas as combinações…
                        </div>
                    ) : sugestoes.lista.length === 0 ? (
                        <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                            Nenhuma troca melhora os dois grupos juntos: a composição atual já é a melhor que dá para fazer com uma troca.
                        </div>
                    ) : (
                        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                            {sugestoes.lista.map(s => (
                                <li key={`${s.pessoaA.id}|${s.pessoaB?.id ?? ''}|${s.grupoB}`} className="border border-slate-200 rounded-lg px-3 py-2 flex items-start gap-3">
                                    <div className="flex-1 min-w-0 space-y-1">
                                        <div className="text-xs text-slate-700 flex items-center gap-1.5 flex-wrap">
                                            {s.tipo === 'troca' ? (
                                                <>
                                                    <b>{s.pessoaA.nome}</b> <span className="text-slate-400">({s.grupoA})</span>
                                                    <ArrowLeftRight size={12} className="text-slate-400" />
                                                    <b>{s.pessoaB!.nome}</b> <span className="text-slate-400">({s.grupoB})</span>
                                                </>
                                            ) : (
                                                <>
                                                    <b>{s.pessoaA.nome}</b> <span className="text-slate-400">{s.grupoA}</span>
                                                    <ArrowRight size={12} className="text-slate-400" />
                                                    <span className="text-slate-600">{s.grupoB}</span>
                                                </>
                                            )}
                                            <span className="ml-auto text-[10px] font-bold text-emerald-700 bg-emerald-50 rounded-full px-2 py-0.5">+{Math.round(s.ganho)} pts</span>
                                        </div>
                                        <LinhaDoGrupo code={s.grupoA} hex={hex(s.grupoA)} antes={s.antes[s.grupoA]} depois={s.depois[s.grupoA]} />
                                        <LinhaDoGrupo code={s.grupoB} hex={hex(s.grupoB)} antes={s.antes[s.grupoB]} depois={s.depois[s.grupoB]} />
                                    </div>
                                    <button
                                        onClick={() => sugestoes.onAplicar(s)}
                                        className="shrink-0 px-2.5 py-1 rounded-md bg-blue-600 text-white text-[11px] font-semibold hover:bg-blue-700"
                                    >
                                        Aplicar
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    <p className="text-[10px] text-slate-400 mt-2">
                        Cada sugestão vale sozinha, contra a composição de agora. Ao aplicar uma, a lista é refeita. "pts" = soma dos quatro percentuais.
                    </p>
                </div>
            )}
        </div>
    );
};

/**
 * Média simples dos percentuais de todos os grupos — o placar do setor. Cada
 * grupo pesa igual, independente do tamanho: a meta é 100% em todos.
 */
export const mediaDosGrupos = (analises: Record<string, ResilienciaGrupo>) => {
    const lista = Object.values(analises);
    if (lista.length === 0) return null;
    const media = (f: (a: ResilienciaGrupo) => number) => lista.reduce((s, a) => s + f(a), 0) / lista.length;
    const falta1 = media(a => (a.ausencia1.total === 0 ? 100 : (a.ausencia1.absorvidas / a.ausencia1.total) * 100));
    const falta2 = media(a => (a.ausencia2.total === 0 ? 100 : (a.ausencia2.absorvidas / a.ausencia2.total) * 100));
    return { falta1, falta2, geral: (falta1 + falta2) / 2, grupos: lista.length };
};

const MediaDosGrupos: React.FC<{ analises: Record<string, ResilienciaGrupo> }> = ({ analises }) => {
    const m = mediaDosGrupos(analises);
    if (!m) return null;
    const linhas = [
        { rotulo: 'Falta de 1 pessoa', valor: m.falta1 },
        { rotulo: 'Falta de 2 pessoas', valor: m.falta2 },
    ];
    const fGeral = faixa(Math.round(m.geral));
    return (
        <div className="w-60 shrink-0 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div>
                <div className="text-[10px] font-bold uppercase text-slate-500">Média dos {m.grupos} grupos</div>
                <div className="text-[10px] text-slate-400">meta: 100% em tudo</div>
            </div>
            {linhas.map(l => {
                const f = faixa(Math.round(l.valor));
                return (
                    <div key={l.rotulo}>
                        <div className="flex items-baseline justify-between text-[11px]">
                            <span className="text-slate-600">{l.rotulo}</span>
                            <span className={`font-bold tabular-nums ${f.texto}`}>{Math.round(l.valor)}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mt-0.5">
                            <div className={`h-full rounded-full ${f.barra}`} style={{ width: `${l.valor}%` }} />
                        </div>
                    </div>
                );
            })}
            <div className="border-t border-slate-100 pt-3">
                <div className="flex items-baseline justify-between">
                    <span className="text-xs font-bold text-slate-700">Geral</span>
                    <span className={`text-2xl font-bold tabular-nums ${fGeral.texto}`}>{Math.round(m.geral)}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden mt-1">
                    <div className={`h-full rounded-full ${fGeral.barra}`} style={{ width: `${m.geral}%` }} />
                </div>
                <div className={`flex items-center gap-1 text-[10px] font-bold mt-1 ${fGeral.texto}`}>
                    <fGeral.Icone size={11} /> {fGeral.rotulo}
                    <span className="font-normal text-slate-400">· média de falta de 1 e de 2</span>
                </div>
            </div>
        </div>
    );
};

const TREINAMENTOS_VISIVEIS = 10;

const PainelDeTreinamentos: React.FC<{ treinamentos: TreinamentosProps; groups: { code: string; hex: string }[]; totalGrupos: number }> = ({ treinamentos, groups, totalGrupos }) => {
    const [todos, setTodos] = useState(false);
    const hex = (code: string) => groups.find(g => g.code === code)?.hex ?? '#94a3b8';
    const lista = treinamentos.lista ?? [];
    const visiveis = todos ? lista : lista.slice(0, TREINAMENTOS_VISIVEIS);
    return (
        <div className="border-t border-slate-200 pt-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                    <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                        <GraduationCap size={15} className="text-indigo-500" />
                        Sugestões de treinamento
                    </h4>
                    <p className="text-[11px] text-slate-500 max-w-3xl">
                        Para cada pessoa e cada posto que ela ainda não sabe: quanto os percentuais do grupo subiriam se ela tivesse esse conhecimento.
                        Treinamento dá conhecimento, não experiência — com "Exigir experiente" ligado, ele não cria um novo experiente.
                        "Simular" considera o treinamento concluído dentro do Draft (Preencher, vagas, percentuais), sem gravar nada no histórico.
                    </p>
                </div>
                <button
                    onClick={treinamentos.onLigar}
                    className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${treinamentos.ligadas ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-indigo-600 text-white hover:bg-indigo-700'}`}
                >
                    {treinamentos.ligadas ? 'Ocultar treinamentos' : 'Buscar treinamentos'}
                </button>
            </div>

            <SimuladosNoDraft
                itens={treinamentos.simulados}
                icone="🎓"
                rotulo={t => `${t.nome} → ${t.posto}`}
                onRemover={treinamentos.onRemoverSimulado}
                onLimpar={treinamentos.onLimparSimulados}
                cor="bg-indigo-50 border-indigo-200 text-indigo-800"
            />

            {treinamentos.ligadas && treinamentos.lista && (
                lista.length === 0 ? (
                    <div className="mt-3 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                        Nenhum conhecimento novo melhora os percentuais: os grupos já absorvem o que um treinamento resolveria.
                    </div>
                ) : (
                    <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead>
                                <tr className="text-[10px] uppercase text-slate-400 border-b border-slate-200">
                                    <th className="text-left font-bold py-1">Grupo</th>
                                    <th className="text-left font-bold py-1">Treinar</th>
                                    <th className="text-left font-bold py-1">No posto</th>
                                    <th className="text-left font-bold py-1">Falta de 1</th>
                                    <th className="text-left font-bold py-1">Falta de 2</th>
                                    <th className="text-right font-bold py-1">Ganho no grupo</th>
                                    <th className="text-right font-bold py-1" title="Quanto a média geral dos grupos sobe">Média geral</th>
                                    {treinamentos.onSimular && <th />}
                                </tr>
                            </thead>
                            <tbody>
                                {visiveis.map(t => (
                                    <tr key={`${t.pessoa.id}|${t.posto.stationId}`} className="border-b border-slate-100">
                                        <td className="py-1 pr-2">
                                            <span className="flex items-center gap-1 font-bold text-slate-700">
                                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: hex(t.grupo) }} />{t.grupo}
                                            </span>
                                        </td>
                                        <td className="py-1 pr-2 font-semibold text-slate-700 whitespace-nowrap">{t.pessoa.nome}</td>
                                        <td className="py-1 pr-2 whitespace-nowrap">
                                            {t.posto.stationName}
                                            {t.horas ? <span className="text-[10px] text-slate-400"> · {t.horas} h</span> : null}
                                            {t.emTreinamento && (
                                                <span className="ml-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-300">já em treinamento</span>
                                            )}
                                        </td>
                                        <td className="py-1 pr-2"><Variacao antes={t.antes.pct1} depois={t.depois.pct1} /></td>
                                        <td className="py-1 pr-2"><Variacao antes={t.antes.pct2} depois={t.depois.pct2} /></td>
                                        <td className="py-1 text-right">
                                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 rounded-full px-2 py-0.5">+{Math.round(t.ganho)} pts</span>
                                        </td>
                                        <td className="py-1 text-right tabular-nums text-emerald-700 font-semibold">
                                            +{(t.ganho / (2 * Math.max(1, totalGrupos))).toFixed(1)}%
                                        </td>
                                        {treinamentos.onSimular && (
                                            <td className="py-1 pl-3 text-right">
                                                <button
                                                    onClick={() => treinamentos.onSimular!(t)}
                                                    className="px-2.5 py-1 rounded-md bg-indigo-600 text-white text-[11px] font-semibold hover:bg-indigo-700 whitespace-nowrap"
                                                    title={`Considera ${t.pessoa.nome} treinado em ${t.posto.stationName} no Draft (não grava nada no histórico)`}
                                                >
                                                    Simular
                                                </button>
                                            </td>
                                        )}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {lista.length > TREINAMENTOS_VISIVEIS && (
                            <button onClick={() => setTodos(v => !v)} className="mt-2 text-xs font-semibold text-indigo-600 hover:underline">
                                {todos ? 'Mostrar menos' : `Mostrar mais (${lista.length})`}
                            </button>
                        )}
                        <p className="text-[10px] text-slate-400 mt-2">
                            Cada linha vale sozinha, contra a composição de agora — dois treinamentos no mesmo grupo não somam necessariamente.
                            Quem tem o mesmo conjunto de postos que um colega do grupo aparece uma vez só (o resultado seria igual).
                        </p>
                    </div>
                )
            )}
        </div>
    );
};

const PROMOCOES_VISIVEIS = 10;

const formatarData = (iso: string) => iso.split('-').reverse().join('/');
/** "3 anos e 2 meses", "8 meses", "menos de 1 mês". */
const tempoDesde = (inicio: string, hoje: string) => {
    const [ya, ma, da] = inicio.split('-').map(Number);
    const [yb, mb, db] = hoje.split('-').map(Number);
    const meses = (yb - ya) * 12 + (mb - ma) - (db < da ? 1 : 0);
    if (meses < 1) return 'menos de 1 mês';
    const anos = Math.floor(meses / 12);
    const resto = meses % 12;
    const a = anos === 1 ? '1 ano' : `${anos} anos`;
    const m = resto === 1 ? '1 mês' : `${resto} meses`;
    return anos === 0 ? m : resto === 0 ? a : `${a} e ${m}`;
};

const PainelDeProficiencia: React.FC<{ proficiencia: ProficienciaProps; exigirExperiente: boolean; groups: { code: string; hex: string }[]; totalGrupos: number }> = ({ proficiencia, exigirExperiente, groups, totalGrupos }) => {
    const [todos, setTodos] = useState(false);
    const hex = (code: string) => groups.find(g => g.code === code)?.hex ?? '#94a3b8';
    const lista = proficiencia.lista ?? [];
    const visiveis = todos ? lista : lista.slice(0, PROMOCOES_VISIVEIS);
    return (
        <div className="border-t border-slate-200 pt-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                    <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                        <Award size={15} className="text-emerald-600" />
                        Sugestões de proficiência (VO → VS)
                    </h4>
                    <p className="text-[11px] text-slate-500 max-w-3xl">
                        Para cada VO num posto que exige experiente: quanto os percentuais do grupo subiriam se ele passasse a VS ali.
                        Ajuda a priorizar a avaliação de quem é VO há mais tempo. "Simular" considera a pessoa VS no posto dentro do Draft, sem gravar avaliação.
                    </p>
                </div>
                <button
                    onClick={proficiencia.onLigar}
                    className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${proficiencia.ligadas ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-emerald-600 text-white hover:bg-emerald-700'}`}
                >
                    {proficiencia.ligadas ? 'Ocultar proficiência' : 'Buscar proficiência'}
                </button>
            </div>

            <SimuladosNoDraft
                itens={proficiencia.simulados}
                icone="⬆"
                rotulo={t => `${t.nome} VS em ${t.posto}`}
                onRemover={proficiencia.onRemoverSimulado}
                onLimpar={proficiencia.onLimparSimulados}
                cor="bg-emerald-50 border-emerald-200 text-emerald-800"
            />

            {proficiencia.ligadas && !exigirExperiente && (
                <div className="mt-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Ligue "Exigir experiente" na barra superior do Draft: sem essa regra ser VO ou VS não muda a cobertura, e não há o que sugerir.
                </div>
            )}

            {proficiencia.ligadas && exigirExperiente && proficiencia.lista && (
                lista.length === 0 ? (
                    <div className="mt-3 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                        Nenhuma passagem a VS melhora os percentuais: os grupos já têm experientes suficientes onde precisam.
                    </div>
                ) : (
                    <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead>
                                <tr className="text-[10px] uppercase text-slate-400 border-b border-slate-200">
                                    <th className="text-left font-bold py-1">Grupo</th>
                                    <th className="text-left font-bold py-1">VO</th>
                                    <th className="text-left font-bold py-1">No posto</th>
                                    <th className="text-left font-bold py-1">VO há</th>
                                    <th className="text-left font-bold py-1">Falta de 1</th>
                                    <th className="text-left font-bold py-1">Falta de 2</th>
                                    <th className="text-right font-bold py-1">Ganho no grupo</th>
                                    <th className="text-right font-bold py-1" title="Quanto a média geral dos grupos sobe">Média geral</th>
                                    {proficiencia.onSimular && <th />}
                                </tr>
                            </thead>
                            <tbody>
                                {visiveis.map(t => (
                                    <tr key={`${t.pessoa.id}|${t.posto.stationId}`} className="border-b border-slate-100">
                                        <td className="py-1 pr-2">
                                            <span className="flex items-center gap-1 font-bold text-slate-700">
                                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: hex(t.grupo) }} />{t.grupo}
                                            </span>
                                        </td>
                                        <td className="py-1 pr-2 font-semibold text-slate-700 whitespace-nowrap">{t.pessoa.nome}</td>
                                        <td className="py-1 pr-2 whitespace-nowrap">{t.posto.stationName}</td>
                                        <td className="py-1 pr-2 whitespace-nowrap" title={t.voDesde ? `VO desde ${formatarData(t.voDesde)}` : undefined}>
                                            {t.voDesde ? tempoDesde(t.voDesde, proficiencia.hoje) : <span className="text-slate-400">—</span>}
                                        </td>
                                        <td className="py-1 pr-2"><Variacao antes={t.antes.pct1} depois={t.depois.pct1} /></td>
                                        <td className="py-1 pr-2"><Variacao antes={t.antes.pct2} depois={t.depois.pct2} /></td>
                                        <td className="py-1 text-right">
                                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 rounded-full px-2 py-0.5">+{Math.round(t.ganho)} pts</span>
                                        </td>
                                        <td className="py-1 text-right tabular-nums text-emerald-700 font-semibold">
                                            +{(t.ganho / (2 * Math.max(1, totalGrupos))).toFixed(1)}%
                                        </td>
                                        {proficiencia.onSimular && (
                                            <td className="py-1 pl-3 text-right">
                                                <button
                                                    onClick={() => proficiencia.onSimular!(t)}
                                                    className="px-2.5 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 whitespace-nowrap"
                                                    title={`Considera ${t.pessoa.nome} VS em ${t.posto.stationName} no Draft (não grava avaliação)`}
                                                >
                                                    Simular
                                                </button>
                                            </td>
                                        )}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {lista.length > PROMOCOES_VISIVEIS && (
                            <button onClick={() => setTodos(v => !v)} className="mt-2 text-xs font-semibold text-emerald-700 hover:underline">
                                {todos ? 'Mostrar menos' : `Mostrar mais (${lista.length})`}
                            </button>
                        )}
                        <p className="text-[10px] text-slate-400 mt-2">
                            Cada linha vale sozinha, contra a composição de agora. É uma simulação: a passagem a VS continua sendo decidida na avaliação, no Mapa de Proficiência.
                        </p>
                    </div>
                )
            )}
        </div>
    );
};

/** "+12 pts" verde, "−8 pts" vermelho, "0 pts" cinza. */
const Ganho: React.FC<{ pontos: number; totalGrupos: number }> = ({ pontos, totalGrupos }) => {
    const p = Math.round(pontos);
    const media = pontos / (2 * Math.max(1, totalGrupos));
    const cor = p > 0 ? 'text-emerald-700 bg-emerald-50' : p < 0 ? 'text-red-700 bg-red-50' : 'text-slate-600 bg-slate-100';
    const sinal = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '');
    return (
        <span className="flex items-center gap-2 text-[11px]">
            <span className={`font-bold rounded-full px-2 py-0.5 ${cor}`}>{sinal(p)}{Math.abs(p)} pts</span>
            <span className="text-slate-500">média geral <b className={p > 0 ? 'text-emerald-700' : p < 0 ? 'text-red-700' : 'text-slate-600'}>{sinal(media)}{Math.abs(media).toFixed(1)}%</b></span>
        </span>
    );
};

const SELECT = 'text-xs border border-slate-300 rounded-md px-2 py-1.5 bg-white min-w-[10rem]';

/** Seletor de empregado agrupado por grupo, comum às duas simulações. */
const SeletorDePessoa: React.FC<{ grupos: SimulacaoLivreProps['grupos']; valor: string; onEscolher: (id: string) => void; rotulo: string }> = ({ grupos, valor, onEscolher, rotulo }) => (
    <select className={SELECT} value={valor} onChange={e => onEscolher(e.target.value)} aria-label={rotulo}>
        <option value="">Empregado…</option>
        {grupos.map(g => (
            <optgroup key={g.code} label={g.code}>
                {[...g.membros].sort((a, b) => a.nome.localeCompare(b.nome)).map(m => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </optgroup>
        ))}
    </select>
);

/** Treinamento e permuta lado a lado: cada um com o seu empregado, sem alternar. */
const SimulacaoLivre: React.FC<{ props: SimulacaoLivreProps; groups: { code: string; hex: string }[]; totalGrupos: number }> = ({ props, groups, totalGrupos }) => {
    const { postos, grupos, onSimularTreinamento, onAplicarMudanca } = props;
    const hex = (code: string) => groups.find(g => g.code === code)?.hex ?? '#94a3b8';

    // ── Treinamento ──
    const [pessoaT, setPessoaT] = useState('');
    const [posto, setPosto] = useState('');
    const membroT = grupos.flatMap(g => g.membros).find(m => m.id === pessoaT);
    const postosNovos = postos.filter(p => p.vagas > 0 && membroT && !membroT.sabe.has(p.stationId));
    const treino = useMemo(
        () => (pessoaT && posto ? avaliarTreinamento(postos, grupos, pessoaT, posto) : null),
        [pessoaT, posto, postos, grupos]
    );

    // ── Permuta entre grupos ──
    const [pessoaP, setPessoaP] = useState('');
    const [destino, setDestino] = useState('');
    const [troca, setTroca] = useState('');
    const grupoDaPessoa = grupos.find(g => g.membros.some(m => m.id === pessoaP));
    const grupoDestino = grupos.find(g => g.code === destino);
    const mudanca = useMemo(
        () => (pessoaP && destino ? avaliarMudancaDeGrupo(postos, grupos, pessoaP, destino, troca || undefined) : null),
        [pessoaP, destino, troca, postos, grupos]
    );

    const CARTAO = 'bg-white/70 border border-slate-200 rounded-lg p-3 flex flex-col gap-2 min-w-0';
    const TITULO = 'text-[11px] font-bold uppercase text-violet-700';

    return (
        <div className="border border-violet-200 bg-violet-50/30 rounded-xl p-4">
            <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <FlaskConical size={15} className="text-violet-600" />
                Simular uma mudança
            </h4>
            <p className="text-[11px] text-slate-500 max-w-3xl">
                Escolha um treinamento ou uma permuta qualquer e veja o efeito nos percentuais antes de decidir — inclusive quando piora.
            </p>

            <div className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-3">
                <section className={CARTAO} aria-label="Simular treinamento">
                    <span className={TITULO}>Treinamento</span>
                    <div className="flex flex-wrap items-center gap-2">
                        <SeletorDePessoa grupos={grupos} valor={pessoaT} onEscolher={id => { setPessoaT(id); setPosto(''); }} rotulo="Empregado do treinamento" />
                        <select className={SELECT} value={posto} onChange={e => setPosto(e.target.value)} disabled={!membroT} aria-label="Posto do treinamento">
                            <option value="">{membroT && postosNovos.length === 0 ? 'Já sabe todos os postos' : 'Treinar no posto…'}</option>
                            {postosNovos.map(p => <option key={p.stationId} value={p.stationId}>{p.stationName}</option>)}
                        </select>
                    </div>
                    {treino && (
                        <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center gap-3 flex-wrap">
                            <div className="flex-1 min-w-0 space-y-1">
                                <div className="text-xs text-slate-700"><b>{treino.pessoa.nome}</b> aprende <b>{treino.posto.stationName}</b></div>
                                <LinhaDoGrupo code={treino.grupo} hex={hex(treino.grupo)} antes={treino.antes} depois={treino.depois} />
                                <Ganho pontos={treino.ganho} totalGrupos={totalGrupos} />
                            </div>
                            <button
                                onClick={() => onSimularTreinamento(treino)}
                                className="shrink-0 px-2.5 py-1 rounded-md bg-indigo-600 text-white text-[11px] font-semibold hover:bg-indigo-700"
                                title="Considera o treinamento concluído dentro do Draft (não grava nada no histórico)"
                            >
                                Simular no Draft
                            </button>
                        </div>
                    )}
                </section>

                <section className={CARTAO} aria-label="Simular permuta entre grupos">
                    <span className={TITULO}>Permuta entre grupos</span>
                    <div className="flex flex-wrap items-center gap-2">
                        <SeletorDePessoa grupos={grupos} valor={pessoaP} onEscolher={id => { setPessoaP(id); setDestino(''); setTroca(''); }} rotulo="Empregado da permuta" />
                        <select className={SELECT} value={destino} onChange={e => { setDestino(e.target.value); setTroca(''); }} disabled={!grupoDaPessoa} aria-label="Grupo de destino">
                            <option value="">Para o grupo…</option>
                            {grupos.filter(g => g.code !== grupoDaPessoa?.code).map(g => <option key={g.code} value={g.code}>{g.code}</option>)}
                        </select>
                        <select className={SELECT} value={troca} onChange={e => setTroca(e.target.value)} disabled={!grupoDestino} aria-label="Trocar com">
                            <option value="">Sem troca (só mudar)</option>
                            {[...(grupoDestino?.membros ?? [])].sort((a, b) => a.nome.localeCompare(b.nome)).map(m => (
                                <option key={m.id} value={m.id}>Trocar com {m.nome}</option>
                            ))}
                        </select>
                    </div>
                    {mudanca && (
                        <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center gap-3 flex-wrap">
                            <div className="flex-1 min-w-0 space-y-1">
                                <div className="text-xs text-slate-700 flex items-center gap-1.5 flex-wrap">
                                    <b>{mudanca.pessoaA.nome}</b> <span className="text-slate-400">({mudanca.grupoA})</span>
                                    {mudanca.pessoaB ? (
                                        <><ArrowLeftRight size={12} className="text-slate-400" /><b>{mudanca.pessoaB.nome}</b> <span className="text-slate-400">({mudanca.grupoB})</span></>
                                    ) : (
                                        <><ArrowRight size={12} className="text-slate-400" /><span>{mudanca.grupoB}</span></>
                                    )}
                                </div>
                                <LinhaDoGrupo code={mudanca.grupoA} hex={hex(mudanca.grupoA)} antes={mudanca.antes[mudanca.grupoA]} depois={mudanca.depois[mudanca.grupoA]} />
                                <LinhaDoGrupo code={mudanca.grupoB} hex={hex(mudanca.grupoB)} antes={mudanca.antes[mudanca.grupoB]} depois={mudanca.depois[mudanca.grupoB]} />
                                <Ganho pontos={mudanca.ganho} totalGrupos={totalGrupos} />
                                {mudanca.perdeCobertura && (
                                    <div className="flex items-center gap-1 text-[11px] text-red-700">
                                        <AlertTriangle size={12} /> Um dos grupos passa a não cobrir todas as vagas nem com todos presentes.
                                    </div>
                                )}
                            </div>
                            <button
                                onClick={() => onAplicarMudanca(mudanca)}
                                className="shrink-0 px-2.5 py-1 rounded-md bg-blue-600 text-white text-[11px] font-semibold hover:bg-blue-700"
                                title="Aplica no Draft; dá para desfazer em Sugestões de mudança de grupo"
                            >
                                Aplicar no Draft
                            </button>
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
};

const GroupResiliencePanel: React.FC<GroupResiliencePanelProps> = ({ groups, analises, exigirExperiente, sugestoes, treinamentos, proficiencia, simulacaoLivre }) => {
    const [selecionado, setSelecionado] = useState<string>(groups[0]?.code ?? '');
    /** Par em foco no mapa, por índice em `analise.membros` (i === j: sozinho). */
    const [parEmFoco, setParEmFoco] = useState<[number, number] | null>(null);

    const analise = analises[selecionado];
    const corDoGrupo = groups.find(g => g.code === selecionado)?.hex ?? '#3b82f6';

    // Quem mais pesa primeiro: descobre vaga sozinho > mais conhecimentos
    const ordem = useMemo(() => {
        if (!analise) return [];
        return analise.membros
            .map((m, i) => ({ m, i }))
            .sort((a, b) =>
                b.m.descobertas - a.m.descobertas ||
                b.m.conhecimentos - a.m.conhecimentos ||
                a.m.nome.localeCompare(b.m.nome));
    }, [analise]);
    const maxConhecimentos = Math.max(1, ...(analise?.membros.map(m => m.conhecimentos) ?? [0]));
    const criticos = ordem.filter(({ m }) => m.descobertas > 0).length;
    const emFoco = (i: number) => !!parEmFoco && (parEmFoco[0] === i || parEmFoco[1] === i);

    // Texto do quadrado em foco; os postos saem de `detalhar`, sob demanda
    const detalheDoPar = useMemo(() => {
        if (!analise || !parEmFoco) return null;
        const [i, j] = parEmFoco;
        const a = analise.membros[i];
        const b = analise.membros[j];
        const d = analise.pares[i][j];
        return {
            nomes: i === j ? [a.nome] : [a.nome, b.nome],
            descobertas: d,
            postos: d === 0 ? [] : i === j ? a.podemFicarDescobertos : analise.detalhar([a.id, b.id]),
            soJuntos: i !== j && d > 0 && a.descobertas === 0 && b.descobertas === 0,
        };
    }, [analise, parEmFoco]);

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center justify-between gap-4 flex-wrap">
                <p className="text-[11px] text-slate-500 max-w-3xl">
                    <b>Absorvida</b> = quem sobra no grupo consegue cobrir todas as vagas, trocando de posto se for preciso.
                    Faltar quem sabe muitos postos, ou é o único que sabe um posto, costuma não ser absorvido.
                </p>
            </div>

            {/* Resumo por grupo */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
                {groups.map(g => {
                    const a = analises[g.code];
                    if (!a) return null;
                    const ativo = g.code === selecionado;
                    const f = faixa(pctDe(a.ausencia2.absorvidas, a.ausencia2.total));
                    return (
                        <button
                            key={g.code}
                            onClick={() => { setSelecionado(g.code); setParEmFoco(null); }}
                            className={`text-left rounded-xl border p-3 space-y-2 transition-colors ${ativo ? 'border-blue-400 ring-2 ring-blue-100 bg-white' : 'border-slate-200 bg-slate-50/50 hover:bg-white'}`}
                        >
                            <div className="flex items-center justify-between">
                                <span className="flex items-center gap-2 font-bold text-slate-800 text-sm">
                                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: g.hex }} />
                                    {g.code}
                                </span>
                                <span className={`flex items-center gap-1 text-[10px] font-bold ${f.texto}`}>
                                    <f.Icone size={12} /> {f.rotulo}
                                </span>
                            </div>
                            <div className="text-[10px] text-slate-500">
                                {a.membros.length} pessoas · vagas cobertas{' '}
                                <span className={`font-bold ${a.cobertasBase < a.totalVagas ? 'text-red-600' : 'text-slate-700'}`}>{a.cobertasBase}/{a.totalVagas}</span>
                            </div>
                            <Medidor titulo="Falta de 1 pessoa" absorvidas={a.ausencia1.absorvidas} total={a.ausencia1.total} />
                            <Medidor titulo="Falta de 2 pessoas" absorvidas={a.ausencia2.absorvidas} total={a.ausencia2.total} />
                        </button>
                    );
                })}
            </div>

            {analise && (
                <>
                    {analise.cobertasBase < analise.totalVagas && (
                        <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                            {analise.totalVagas - analise.cobertasBase === 1
                                ? <>O {selecionado} já não cobre 1 vaga com todos presentes — é uma falta que já aconteceu. Por isso a falta de 1 está em 0%, e a falta de 2 é a de mais uma pessoa além dela. A lista e o mapa abaixo mostram o que se perde além dessa vaga.</>
                                : <>O {selecionado} já não cobre {analise.totalVagas - analise.cobertasBase} vagas com todos presentes — as faltas de 1 e de 2 já aconteceram (0%). A lista e o mapa abaixo mostram o que se perde além dessas vagas.</>}
                        </div>
                    )}

                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
                        {/* Falta de 1 */}
                        <div>
                            <h4 className="text-sm font-bold text-slate-800">Se esta pessoa faltar — {selecionado}</h4>
                            <p className="text-[11px] text-slate-500 mb-2">
                                {criticos === 0
                                    ? 'Qualquer falta individual é absorvida.'
                                    : `${criticos} pessoa(s) cuja falta sozinha já deixa vaga sem cobertura. Quando há mais de um posto listado, o remanejamento escolhe qual fica vazio.`}
                            </p>
                            <table className="w-full text-xs">
                                <thead>
                                    <tr className="text-[10px] uppercase text-slate-400 border-b border-slate-200">
                                        <th className="text-left font-bold py-1">Empregado</th>
                                        <th className="text-left font-bold py-1 w-24">Postos que sabe</th>
                                        <th className="text-left font-bold py-1">O que acontece</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {ordem.map(({ m, i }) => (
                                        <tr
                                            key={m.id}
                                            className={`border-b border-slate-100 align-top cursor-pointer ${emFoco(i) ? 'bg-blue-50' : 'hover:bg-slate-50'}`}
                                            onClick={() => setParEmFoco([i, i])}
                                        >
                                            <td className="py-1 font-semibold text-slate-700 whitespace-nowrap pr-2">{m.nome}</td>
                                            <td className="py-1 pr-2">
                                                <div className="flex items-center gap-1.5 mt-1">
                                                    <div className="h-1.5 rounded bg-slate-100 w-14 overflow-hidden">
                                                        <div className="h-full rounded" style={{ width: `${(m.conhecimentos / maxConhecimentos) * 100}%`, backgroundColor: corDoGrupo }} />
                                                    </div>
                                                    <span className="text-slate-600 tabular-nums">{m.conhecimentos}</span>
                                                </div>
                                            </td>
                                            <td className="py-1">
                                                {m.descobertas === 0 ? (
                                                    <span className="text-slate-400">absorvida</span>
                                                ) : (
                                                    <span className="text-red-700">
                                                        <b>{vagasTexto(m.descobertas)}</b> {postosTexto(m.podemFicarDescobertos)}
                                                    </span>
                                                )}
                                                {m.unicoEm.length > 0 && (
                                                    <div className="text-[10px] text-amber-700">único que sabe {m.unicoEm.join(', ')}</div>
                                                )}
                                                {m.unicoExperienteEm.length > 0 && (
                                                    <div className="text-[10px] text-amber-700">único experiente em {m.unicoExperienteEm.join(', ')}</div>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Falta de 2: mapa de pares */}
                        <div>
                            <h4 className="text-sm font-bold text-slate-800">Falta de duas pessoas — mapa de pares</h4>
                            <p className="text-[11px] text-slate-500 mb-2">
                                Cada quadrado é um par ausente ao mesmo tempo; a diagonal é a pessoa sozinha. Passe o mouse ou clique para ver os postos descobertos.
                            </p>
                            <div className="flex flex-wrap items-start gap-6">
                            <div className="overflow-x-auto">
                                <table className="border-separate" style={{ borderSpacing: 2 }}>
                                    <thead>
                                        <tr>
                                            <th />
                                            {ordem.map(({ m, i }) => (
                                                <th key={m.id} className="align-bottom p-0">
                                                    <div
                                                        className={`text-[9px] font-semibold whitespace-nowrap mx-auto ${emFoco(i) ? 'text-blue-700' : 'text-slate-500'}`}
                                                        style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
                                                    >
                                                        {m.nome}
                                                    </div>
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {ordem.map(({ m: a, i }) => (
                                            <tr key={a.id}>
                                                <td className={`text-[9px] font-semibold whitespace-nowrap pr-1 text-right ${emFoco(i) ? 'text-blue-700' : 'text-slate-500'}`}>{a.nome}</td>
                                                {ordem.map(({ m: b, i: j }) => {
                                                    const d = analise.pares[i][j];
                                                    const focado = !!parEmFoco && ((parEmFoco[0] === i && parEmFoco[1] === j) || (parEmFoco[0] === j && parEmFoco[1] === i));
                                                    return (
                                                        <td
                                                            key={b.id}
                                                            title={i === j ? `Sem ${a.nome}` : `Sem ${a.nome} e ${b.nome}`}
                                                            onMouseEnter={() => setParEmFoco([i, j])}
                                                            onClick={() => setParEmFoco([i, j])}
                                                            className={`w-4 h-4 min-w-[16px] rounded-[3px] cursor-pointer text-[8px] text-center font-bold leading-4 ${corDoImpacto(d)} ${d >= 2 ? 'text-white' : 'text-red-900'} ${i === j ? 'ring-1 ring-slate-400' : ''} ${focado ? 'ring-2 ring-blue-500' : ''}`}
                                                        >
                                                            {d > 0 ? d : ''}
                                                        </td>
                                                    );
                                                })}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <MediaDosGrupos analises={analises} />
                            </div>
                            <div className="flex items-center gap-3 mt-2 text-[10px] text-slate-500">
                                <span className="font-bold uppercase">Vagas sem cobertura</span>
                                {['absorvida', '1', '2', '3+'].map((r, k) => (
                                    <span key={r} className="flex items-center gap-1">
                                        <span className={`w-3 h-3 rounded-[3px] ${CELULA_PAR[k]}`} /> {r}
                                    </span>
                                ))}
                            </div>
                            <div className="mt-2 min-h-[3rem] text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                                {detalheDoPar ? (
                                    <>
                                        <div>
                                            {detalheDoPar.nomes.map((nome, k) => (
                                                <React.Fragment key={nome}>
                                                    {k > 0 && <span className="text-slate-400"> + </span>}
                                                    <span className="font-bold text-slate-700">{nome}</span>
                                                </React.Fragment>
                                            ))}
                                            {detalheDoPar.nomes.length === 1 && <span className="text-slate-400"> (sozinho)</span>}
                                        </div>
                                        {detalheDoPar.descobertas === 0 ? (
                                            <div className="text-emerald-700">O grupo se recompõe.</div>
                                        ) : (
                                            <div className="text-red-700">
                                                <b>{vagasTexto(detalheDoPar.descobertas)}</b> {postosTexto(detalheDoPar.postos)}
                                            </div>
                                        )}
                                        {detalheDoPar.soJuntos && (
                                            <div className="text-[10px] text-slate-500">Nenhum dos dois quebra sozinho: é a combinação que pesa.</div>
                                        )}
                                    </>
                                ) : (
                                    <span className="text-slate-500">Escolha um quadrado ou uma pessoa para ver o detalhe.</span>
                                )}
                            </div>
                        </div>
                    </div>
                </>
            )}

            {simulacaoLivre && <SimulacaoLivre props={simulacaoLivre} groups={groups} totalGrupos={Object.keys(analises).length} />}
            {sugestoes && <PainelDeSugestoes sugestoes={sugestoes} groups={groups} />}
            {treinamentos && <PainelDeTreinamentos treinamentos={treinamentos} groups={groups} totalGrupos={Object.keys(analises).length} />}
            {proficiencia && <PainelDeProficiencia proficiencia={proficiencia} exigirExperiente={exigirExperiente} groups={groups} totalGrupos={Object.keys(analises).length} />}
        </div>
    );
};

export default GroupResiliencePanel;
