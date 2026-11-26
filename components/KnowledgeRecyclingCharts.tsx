import React from 'react';
import { BarChart2 } from 'lucide-react';
import { ResumoReciclagem, STATUS_RECICLAGEM_INFO, StatusReciclagem } from '../utils/knowledgeRecycling';

/**
 * Gráficos de reciclagem ao lado do Mapa de Proficiência — os mesmos do antigo
 * "Monitoramento de Conhecimentos" (Estatísticas): rosca de status e
 * disponibilidade × risco por posto. Contam o que a tabela mostra (grupo e
 * busca aplicados).
 */
type ParteDoPosto = 'criticos' | 'em_dia' | 'todos';

interface Props {
    resumo: ResumoReciclagem | null;
    /** Status filtrado pela rosca (realçado); clique de novo desfaz. */
    statusAtivo: StatusReciclagem | null;
    onStatus: (status: StatusReciclagem) => void;
    parteAtivaDoPosto: (nomePosto: string) => ParteDoPosto | null;
    onPosto: (nomePosto: string, parte: ParteDoPosto) => void;
}

/**
 * Os gráficos são também filtros: pedaço da rosca (ou a legenda) filtra quem
 * tem ao menos um posto naquela situação; a barra de um posto filtra a coluna
 * dele — parte crítica, parte em dia, ou o nome (todos os habilitados).
 */
const KnowledgeRecyclingCharts: React.FC<Props> = ({ resumo, statusAtivo, onStatus, parteAtivaDoPosto, onPosto }) => {
    if (!resumo) {
        return (
            <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-400">
                Carregando as operações dos últimos 365 dias…
            </div>
        );
    }
    const { total, emDia, reciclagem, semRegistro } = resumo;
    const c = 2 * Math.PI * 58;
    const fatia = (n: number) => (n / (total || 1)) * c;

    return (
        <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col items-center text-center">
                <div className="text-[10px] font-black uppercase text-slate-400 mb-3 tracking-widest">Status de operação</div>
                <div className="relative w-32 h-32 flex items-center justify-center">
                    <svg className="w-full h-full -rotate-90" viewBox="0 0 128 128">
                        {([['em_dia', emDia, 0], ['reciclagem', reciclagem, emDia], ['sem_registro', semRegistro, emDia + reciclagem]] as const).map(([st, n, antes]) => (
                            <circle
                                key={st}
                                cx="64" cy="64" r="58" fill="transparent"
                                stroke={STATUS_RECICLAGEM_INFO[st].cor}
                                strokeWidth={statusAtivo === st ? 16 : 12}
                                opacity={statusAtivo && statusAtivo !== st ? 0.3 : 1}
                                strokeDasharray={`${fatia(n)} ${c}`}
                                strokeDashoffset={-fatia(antes)}
                                className="cursor-pointer"
                                onClick={() => onStatus(st)}
                            >
                                <title>{`${STATUS_RECICLAGEM_INFO[st].rotulo}: ${n} — clique para filtrar`}</title>
                            </circle>
                        ))}
                    </svg>
                    <div className="absolute flex flex-col items-center">
                        <span className="text-2xl font-black text-slate-800">{total}</span>
                        <span className="text-[8px] font-bold text-slate-400 uppercase">Conhecimentos</span>
                    </div>
                </div>
                <div className="mt-4 flex flex-col gap-1.5 w-full max-w-[200px]">
                    {([['em_dia', emDia], ['reciclagem', reciclagem], ['sem_registro', semRegistro]] as const).map(([s, n]) => (
                        <button
                            key={s}
                            onClick={() => onStatus(s)}
                            className={`flex justify-between items-center text-[10px] font-bold rounded px-1 -mx-1 ${statusAtivo === s ? 'bg-slate-100 ring-1 ring-slate-300' : 'hover:bg-slate-50'} ${statusAtivo && statusAtivo !== s ? 'opacity-50' : ''}`}
                            title="Clique para filtrar quem tem algum posto nesta situação"
                        >
                            <div className="flex items-center gap-2">
                                <span className={`w-2 h-2 rounded-full ${STATUS_RECICLAGEM_INFO[s].classe}`} />
                                <span className="text-slate-500 uppercase">{STATUS_RECICLAGEM_INFO[s].rotulo}</span>
                            </div>
                            <span className="text-slate-800">{n}</span>
                        </button>
                    ))}
                </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
                <h4 className="text-[10px] font-black uppercase text-slate-500 mb-3 tracking-widest flex items-center gap-2">
                    <BarChart2 size={14} className="text-blue-500" /> Disponibilidade vs risco
                </h4>
                <div className="space-y-4 max-h-[420px] overflow-auto pr-1">
                    {resumo.porPosto.map(({ nome, total: habilitados, criticos }) => {
                        const pct = Math.round((criticos / habilitados) * 100);
                        const ativa = parteAtivaDoPosto(nome);
                        return (
                            <div key={nome} className={ativa ? 'rounded-md bg-indigo-50/60 ring-1 ring-indigo-200 p-1 -m-1' : ''}>
                                <div className="flex justify-between items-end mb-1 gap-2">
                                    <div className="min-w-0">
                                        <button
                                            onClick={() => onPosto(nome, 'todos')}
                                            className={`block text-xs font-black truncate hover:text-indigo-700 ${ativa === 'todos' ? 'text-indigo-700 underline' : 'text-slate-700'}`}
                                            title="Filtrar quem é habilitado neste posto"
                                        >{nome}</button>
                                        <div className="text-[9px] font-bold uppercase text-slate-400">
                                            {habilitados} habilitados · <span className="text-emerald-600">{habilitados - criticos} em dia</span>
                                        </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <span className={`text-[10px] font-black ${pct > 50 ? 'text-red-600' : pct > 20 ? 'text-amber-600' : 'text-emerald-600'}`}>{pct}% crítico</span>
                                        <div className="text-[8px] font-bold uppercase text-slate-400">{criticos} pessoas</div>
                                    </div>
                                </div>
                                <div className="h-3 w-full bg-slate-100 rounded-full flex overflow-hidden">
                                    <button
                                        onClick={() => onPosto(nome, 'criticos')}
                                        className={`${pct > 50 ? 'bg-red-500' : 'bg-amber-500'} ${ativa && ativa !== 'criticos' ? 'opacity-30' : ''} hover:brightness-110`}
                                        style={{ width: `${pct}%` }}
                                        title={`${criticos} precisando reciclagem ou sem registro — clique para filtrar`}
                                    />
                                    <button
                                        onClick={() => onPosto(nome, 'em_dia')}
                                        className={`bg-emerald-500 ${ativa && ativa !== 'em_dia' ? 'opacity-30' : ''} hover:brightness-110`}
                                        style={{ width: `${100 - pct}%` }}
                                        title={`${habilitados - criticos} em dia — clique para filtrar`}
                                    />
                                </div>
                            </div>
                        );
                    })}
                </div>
                <p className="mt-3 text-[10px] text-slate-500 italic">
                    Crítico = sem operar o posto há mais de 6 meses, ou sem registro de operação nos últimos 365 dias.
                    Clique num pedaço dos gráficos para filtrar a tabela; clique de novo para desfazer.
                </p>
            </div>
        </div>
    );
};

export default KnowledgeRecyclingCharts;
