import React from 'react';
import { CornerUpLeft } from 'lucide-react';

/**
 * Alterna "Todas" (oportunidades de reforço) × "Obrigatórias" (sem as
 * remanejáveis: vagas que gente do próprio turno, no treinamento ou no Extras, fecha). Largura fixa: trocar de estado não pode
 * empurrar os números ao lado. Estado em `useSoVagasObrigatorias`.
 */
const BotaoVagasObrigatorias: React.FC<{
    soObrigatorias: boolean;
    onAlternar: () => void;
    className?: string;
}> = ({ soObrigatorias, onAlternar, className = '' }) => (
    <button
        type="button"
        onClick={onAlternar}
        aria-pressed={soObrigatorias}
        className={`flex flex-col items-center justify-center w-[72px] shrink-0 px-1 py-1 rounded-lg border text-[8px] font-bold uppercase tracking-tighter leading-tight transition-colors ${soObrigatorias
            ? 'bg-red-50 border-red-300 text-red-700 hover:bg-red-100'
            : 'bg-white/50 border-slate-200 text-slate-500 hover:bg-slate-50'} ${className}`}
        title={soObrigatorias
            ? 'Mostrando só as vagas OBRIGATÓRIAS: sem as remanejáveis (que fecham cancelando um treinamento ou tirando alguém do Extras). Clique para ver todas as oportunidades.'
            : 'Mostrando TODAS as oportunidades de reforço, inclusive as remanejáveis (↰). Clique para ver só as obrigatórias.'}
    >
        {soObrigatorias
            ? <span className="text-[12px] leading-none">❗</span>
            : <CornerUpLeft size={13} strokeWidth={3} className="text-sky-600" />}
        {soObrigatorias ? 'Obrigatórias' : 'Todas'}
    </button>
);

export default BotaoVagasObrigatorias;
