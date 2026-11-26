import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Briefcase, GraduationCap, Plus, X } from 'lucide-react';
import type { CandidatoAoAdm, ImpactoNoGrupo, PontuacaoGrupo } from '../utils/groupResilience';

/**
 * Modais do Draft que medem o efeito de UMA pessoa na força de recomposição:
 * entrar num grupo (clique num Disponível) e sair de um grupo para o ADM.
 * As contas são de `impactoDeEntrada` / `candidatosAoAdm`; aqui é só a tela.
 */

type GrupoCor = { code: string; hex: string };

const geral = (p: PontuacaoGrupo) => (p.pct1 + p.pct2) / 2;
const fmt = (v: number) => `${Math.round(v)}%`;

/** Variação em pontos percentuais, com sinal e cor: "+4,2 pp". */
export const formatarDelta = (v: number) => {
    const r = Math.round(v * 10) / 10;
    if (r === 0) return '0 pp';
    return `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(1).replace('.', ',')} pp`;
};

const Delta: React.FC<{ valor: number; forte?: boolean }> = ({ valor, forte }) => {
    const r = Math.round(valor * 10) / 10;
    const cor = r > 0 ? 'text-emerald-700 bg-emerald-50' : r < 0 ? 'text-red-700 bg-red-50' : 'text-slate-500 bg-slate-100';
    return <span className={`inline-block rounded-full px-1.5 py-0.5 tabular-nums whitespace-nowrap ${forte ? 'font-bold' : 'font-semibold'} ${cor}`}>{formatarDelta(valor)}</span>;
};

/** "62% → 75%" e a variação embaixo. */
const Antes: React.FC<{ antes: number; depois: number }> = ({ antes, depois }) => (
    <div className="flex flex-col items-center gap-0.5">
        <span className="tabular-nums whitespace-nowrap text-slate-600">{fmt(antes)} <ArrowRight size={9} className="inline text-slate-400" /> <b className="text-slate-800">{fmt(depois)}</b></span>
        <Delta valor={depois - antes} />
    </div>
);

const Bolinha: React.FC<{ hex: string; code: string }> = ({ hex, code }) => (
    <span className="flex items-center gap-1.5 font-bold text-slate-700">
        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: hex }} />{code}
    </span>
);

const Modal: React.FC<{ titulo: React.ReactNode; subtitulo: React.ReactNode; onFechar: () => void; largura?: string; children: React.ReactNode }> = ({ titulo, subtitulo, onFechar, largura = 'max-w-3xl', children }) => (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[100] flex items-center justify-center p-4" onClick={onFechar}>
        <div className={`bg-white rounded-2xl shadow-2xl w-full ${largura} max-h-[85vh] flex flex-col select-text`} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
                <div>
                    <h3 className="text-base font-bold text-slate-800">{titulo}</h3>
                    <p className="text-xs text-slate-500 mt-0.5">{subtitulo}</p>
                </div>
                <button onClick={onFechar} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100" aria-label="Fechar"><X size={16} /></button>
            </div>
            <div className="overflow-auto p-5">{children}</div>
        </div>
    </div>
);

const TH = 'px-2 py-2 text-[10px] font-bold uppercase text-slate-500 text-center whitespace-nowrap';
const TD = 'px-2 py-2 text-[11px] text-center';

export interface ConhecimentoDoAlvo {
    stationId: string;
    posto: string;
    /** Nível de proficiência no posto (sem avaliações carregadas, ausente). */
    nivel?: string;
    /** Conhecimento que só existe por simulação do Draft. */
    simulado?: boolean;
    /** Treinamento em andamento, ainda sem o conhecimento. */
    treinamento: boolean;
}

/** Postos que a pessoa sabe (com o nível) e os que está treinando. */
const ListaDeConhecimentos: React.FC<{ itens: ConhecimentoDoAlvo[]; comTreinamento: boolean }> = ({ itens, comTreinamento }) => {
    const sabe = itens.filter(c => !c.treinamento);
    const treina = itens.filter(c => c.treinamento);
    return (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[10px] font-bold uppercase text-slate-500 mr-1">Conhecimentos ({sabe.length})</span>
            {sabe.length === 0 && <span className="text-slate-400 italic">nenhum posto do setor</span>}
            {sabe.map(c => (
                <span key={c.stationId} className="flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-700">
                    {c.posto}
                    {c.nivel && <b className="text-[9px] text-blue-700">{c.nivel}</b>}
                    {c.simulado && <span title="Conhecimento simulado no Draft">🎓</span>}
                </span>
            ))}
            {treina.map(c => (
                <span
                    key={c.stationId}
                    className={`flex items-center gap-1 px-2 py-0.5 rounded-full border border-dashed ${comTreinamento ? 'border-amber-400 bg-amber-50 text-amber-800' : 'border-slate-300 text-slate-400'}`}
                    title={comTreinamento ? 'Em treinamento — contado como conhecimento (VO) nesta conta' : 'Em treinamento — fora da conta'}
                >
                    <GraduationCap size={10} />{c.posto}
                </span>
            ))}
        </div>
    );
};

export const ImpactoDoDisponivelModal: React.FC<{
    nome: string;
    /** Onde a pessoa está hoje no Draft (ADM, Ausente…); ausente = Disponíveis. */
    origem?: string;
    grupoProprio: string;
    impactos: ImpactoNoGrupo[];
    groups: GrupoCor[];
    conhecimentos: ConhecimentoDoAlvo[];
    comTreinamento: boolean;
    onToggleTreinamento: () => void;
    onAdicionarExtra: (grupo: string) => void;
    onFechar: () => void;
}> = ({ nome, origem, grupoProprio, impactos, groups, conhecimentos, comTreinamento, onToggleTreinamento, onAdicionarExtra, onFechar }) => {
    const emTreinamento = conhecimentos.filter(c => c.treinamento).length;
    const hex = (code: string) => groups.find(g => g.code === code)?.hex ?? '#94a3b8';
    const melhor = impactos.reduce<ImpactoNoGrupo | null>((m, i) => (!m || i.noGeral.geral > m.noGeral.geral ? i : m), null);
    return (
        <Modal
            titulo={<>Impacto de {nome} em cada grupo{origem && <span className="ml-2 align-middle text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">hoje: {origem}</span>}</>}
            subtitulo={<>Força de recomposição do grupo se {nome} entrar nele (célula ou Extra dá no mesmo: a conta remaneja todo mundo). A última coluna é o efeito na média do Draft — os números do cabeçalho.</>}
            onFechar={onFechar}
        >
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div className="flex-1 min-w-0"><ListaDeConhecimentos itens={conhecimentos} comTreinamento={comTreinamento} /></div>
                <label
                    className={`flex items-center gap-2 shrink-0 text-[11px] font-semibold ${emTreinamento ? 'text-slate-600 cursor-pointer' : 'text-slate-300 cursor-not-allowed'}`}
                    title={emTreinamento ? 'Conta os treinamentos em andamento como conhecimento concluído (VO)' : 'Sem treinamento em andamento num posto do setor'}
                >
                    <button
                        type="button"
                        role="switch"
                        aria-checked={comTreinamento}
                        aria-label="Considerar treinamento"
                        disabled={!emTreinamento}
                        onClick={onToggleTreinamento}
                        className="relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-50"
                        style={{ backgroundColor: comTreinamento && emTreinamento ? '#f59e0b' : '#e2e8f0' }}
                    >
                        <span className={`inline-block h-3 w-3 rounded-full bg-white transition-transform ${comTreinamento && emTreinamento ? 'translate-x-5' : 'translate-x-1'}`} />
                    </button>
                    Considerar treinamento{emTreinamento ? ` (${emTreinamento})` : ''}
                </label>
            </div>
            <table className="w-full border-collapse">
                <thead>
                    <tr className="border-b border-slate-200">
                        <th className={`${TH} text-left`}>Grupo</th>
                        <th className={TH}>1 falta</th>
                        <th className={TH}>2 faltas</th>
                        <th className={TH}>Geral do grupo</th>
                        <th className={TH} title="Variação da média dos grupos: 1 falta · 2 faltas · Geral">No Draft (1 · 2 · Geral)</th>
                        <th className={TH} />
                    </tr>
                </thead>
                <tbody>
                    {impactos.map(i => (
                        <tr key={i.grupo} className={`border-b border-slate-100 ${melhor?.grupo === i.grupo && melhor.noGeral.geral > 0 ? 'bg-emerald-50/50' : ''}`}>
                            <td className={`${TD} text-left`}>
                                <Bolinha hex={hex(i.grupo)} code={i.grupo} />
                                {i.grupo === grupoProprio && <span className="text-[9px] text-slate-400">grupo dele</span>}
                                {i.vagasCobertas > 0 && <div className="text-[9px] font-semibold text-emerald-700">+{i.vagasCobertas} vaga{i.vagasCobertas > 1 ? 's' : ''} coberta{i.vagasCobertas > 1 ? 's' : ''}</div>}
                            </td>
                            <td className={TD}><Antes antes={i.antes.pct1} depois={i.depois.pct1} /></td>
                            <td className={TD}><Antes antes={i.antes.pct2} depois={i.depois.pct2} /></td>
                            <td className={TD}><Antes antes={geral(i.antes)} depois={geral(i.depois)} /></td>
                            <td className={TD}>
                                <div className="flex items-center justify-center gap-1">
                                    <Delta valor={i.noGeral.falta1} />
                                    <Delta valor={i.noGeral.falta2} />
                                    <Delta valor={i.noGeral.geral} forte />
                                </div>
                            </td>
                            <td className={TD}>
                                <button
                                    onClick={() => onAdicionarExtra(i.grupo)}
                                    className="flex items-center gap-1 px-2 py-1 text-[10px] font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md border border-blue-200 whitespace-nowrap"
                                    title={`Põe ${nome} como Extra do ${i.grupo}`}
                                >
                                    <Plus size={10} /> Extra {i.grupo}
                                </button>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </Modal>
    );
};

const CANDIDATOS_VISIVEIS = 15;

export const CandidatosAoAdmModal: React.FC<{
    lista: CandidatoAoAdm[];
    groups: GrupoCor[];
    onMoverParaAdm: (c: CandidatoAoAdm) => void;
    onFechar: () => void;
}> = ({ lista, groups, onMoverParaAdm, onFechar }) => {
    const hex = (code: string) => groups.find(g => g.code === code)?.hex ?? '#94a3b8';
    const [grupo, setGrupo] = useState('');
    const [todos, setTodos] = useState(false);
    const filtrada = useMemo(() => (grupo ? lista.filter(c => c.grupo === grupo) : lista), [lista, grupo]);
    const visiveis = todos ? filtrada : filtrada.slice(0, CANDIDATOS_VISIVEIS);
    return (
        <Modal
            titulo={<span className="flex items-center gap-2"><Briefcase size={16} className="text-slate-500" />Candidatos a sair do grupo para o ADM</span>}
            subtitulo={<>Quem sai custando menos à força de recomposição: primeiro quem não deixa vaga descoberta, depois o menor custo na média do Draft. Mover tira a pessoa do grupo e a põe como Extra do ADM.</>}
            onFechar={onFechar}
            largura="max-w-4xl"
        >
            <div className="flex items-center gap-2 mb-3">
                <label className="text-[11px] font-bold text-slate-500 uppercase">Grupo</label>
                <select value={grupo} onChange={e => setGrupo(e.target.value)} className="text-xs border border-slate-300 rounded-md px-2 py-1 bg-white">
                    <option value="">Todos</option>
                    {groups.map(g => <option key={g.code} value={g.code}>{g.code}</option>)}
                </select>
                <span className="text-[11px] text-slate-400">{filtrada.length} pessoa{filtrada.length === 1 ? '' : 's'} nos grupos do Draft</span>
            </div>
            {filtrada.length === 0 ? (
                <p className="text-xs text-slate-400 italic">Nenhum empregado nos grupos do Draft.</p>
            ) : (
                <table className="w-full border-collapse">
                    <thead>
                        <tr className="border-b border-slate-200">
                            <th className={`${TH} text-left`}>#</th>
                            <th className={`${TH} text-left`}>Empregado</th>
                            <th className={TH}>1 falta</th>
                            <th className={TH}>2 faltas</th>
                            <th className={TH}>Geral do grupo</th>
                            <th className={TH} title="Variação da média dos grupos: 1 falta · 2 faltas · Geral">No Draft (1 · 2 · Geral)</th>
                            <th className={TH} />
                        </tr>
                    </thead>
                    <tbody>
                        {visiveis.map((c, idx) => (
                            <tr key={`${c.grupo}|${c.pessoa.id}`} className={`border-b border-slate-100 ${c.perdeCobertura ? 'bg-red-50/40' : ''}`}>
                                <td className={`${TD} text-left text-slate-400 tabular-nums`}>{idx + 1}</td>
                                <td className={`${TD} text-left`}>
                                    <div className="flex items-center gap-2">
                                        <Bolinha hex={hex(c.grupo)} code={c.grupo} />
                                        <span className="font-semibold text-slate-700">{c.pessoa.nome}</span>
                                    </div>
                                    {c.perdeCobertura && (
                                        <div className="flex items-center gap-1 text-[9px] font-semibold text-red-700 mt-0.5">
                                            <AlertTriangle size={9} /> {-c.vagasCobertas} vaga{c.vagasCobertas < -1 ? 's' : ''} sem cobertura com o grupo completo
                                        </div>
                                    )}
                                </td>
                                <td className={TD}><Antes antes={c.antes.pct1} depois={c.depois.pct1} /></td>
                                <td className={TD}><Antes antes={c.antes.pct2} depois={c.depois.pct2} /></td>
                                <td className={TD}><Antes antes={geral(c.antes)} depois={geral(c.depois)} /></td>
                                <td className={TD}>
                                    <div className="flex items-center justify-center gap-1">
                                        <Delta valor={c.noGeral.falta1} />
                                        <Delta valor={c.noGeral.falta2} />
                                        <Delta valor={c.noGeral.geral} forte />
                                    </div>
                                </td>
                                <td className={TD}>
                                    <button
                                        onClick={() => onMoverParaAdm(c)}
                                        className="flex items-center gap-1 px-2 py-1 text-[10px] font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-md border border-slate-200 whitespace-nowrap"
                                        title={`Tira ${c.pessoa.nome} do ${c.grupo} e põe como Extra do ADM`}
                                    >
                                        <ArrowRight size={10} /> ADM
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {filtrada.length > CANDIDATOS_VISIVEIS && (
                <button onClick={() => setTodos(v => !v)} className="mt-3 text-[11px] font-semibold text-blue-700 hover:underline">
                    {todos ? 'Mostrar menos' : `Mostrar todos (${filtrada.length})`}
                </button>
            )}
        </Modal>
    );
};
