import React, { useState } from 'react';

interface PostoUtil {
    stationId: string;
    isDirect: boolean;
}

interface Props {
    /** Postos ativos do dia, na ordem da grade — um quadradinho por posto. */
    stations: { id: string; name: string }[];
    /** `usefulSkills` da necessidade de reforço do turno (`calculateReinforcementNeeds`). */
    usefulSkills: PostoUtil[];
    hasVacancies: boolean;
}

/**
 * Quadradinhos da linha "Vagas Reforço" da Escala Diária, com o tooltip que diz
 * quais postos o reforço pode ocupar.
 *
 * O posto vago (`isDirect`) não é o único marcado: quem já está no turno e sabe
 * o posto vago pode remanejar, liberando o próprio posto — é a readequação do
 * grupo, calculada em `getUsefulReinforcementSkills`. Sem o tooltip, a célula
 * amarela "ABERTO" e os quadradinhos vermelhos pareciam contar histórias
 * diferentes.
 *
 * O tooltip só é montado durante o hover, com estado local: a linha tem uma
 * célula por turno visível (centenas no modo de 90 dias), e o estado de hover
 * no `DailySchedule` re-renderizaria a grade inteira.
 */
const VagasReforcoPostos: React.FC<Props> = ({ stations, usefulSkills, hasVacancies }) => {
    const [aberto, setAberto] = useState(false);
    const porId = new Map(usefulSkills.map(s => [s.stationId, s]));
    const comTooltip = hasVacancies && usefulSkills.length > 0;

    return (
        <div
            className="relative flex flex-wrap justify-center gap-0.5"
            onMouseEnter={comTooltip ? () => setAberto(true) : undefined}
            onMouseLeave={comTooltip ? () => setAberto(false) : undefined}
        >
            {stations.map(ws => {
                const isUseful = porId.has(ws.id);
                return (
                    <div
                        key={ws.id}
                        title={comTooltip ? undefined : ws.name}
                        className={`w-2 h-2 rounded-sm border border-slate-400 ${isUseful ? (hasVacancies ? 'bg-red-500' : 'bg-emerald-500') : ''}`}
                    />
                );
            })}

            {aberto && (
                <div
                    role="tooltip"
                    className="absolute top-full left-1/2 -translate-x-1/2 mt-2 z-50 w-64 rounded-xl border-2 border-orange-500 bg-white p-3 text-left shadow-xl normal-case tracking-normal"
                >
                    <p className="text-xs font-bold text-slate-900 mb-1.5">Postos que este reforço pode ocupar</p>
                    <ul className="space-y-1">
                        {stations.map(ws => {
                            const util = porId.get(ws.id);
                            return (
                                <li key={ws.id} className={`flex items-center gap-2 text-[11px] ${util ? 'font-bold text-red-700' : 'text-slate-400'}`}>
                                    <span className={`w-3 h-3 shrink-0 rounded-sm border ${util ? 'bg-red-500 border-red-700' : 'border-slate-300'}`} />
                                    <span className="truncate">{ws.name}</span>
                                    {util && (
                                        <span className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[9px] ${util.isDirect ? 'bg-yellow-300 text-yellow-900' : 'bg-red-100 text-red-700'}`}>
                                            {util.isDirect ? 'posto vago' : 'pode cobrir'}
                                        </span>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                    <p className="mt-2 text-[10px] leading-snug text-slate-600">
                        Essa vaga pode ser coberta por qualquer um destes postos devido à readequação do grupo: quem está no turno e sabe o posto vago remaneja, liberando o próprio posto.
                    </p>
                </div>
            )}
        </div>
    );
};

export default VagasReforcoPostos;
