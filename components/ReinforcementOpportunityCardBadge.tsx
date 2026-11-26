import React from 'react';
import { HandHeart, Loader2, CheckCircle2, AlertTriangle, Megaphone, EyeOff } from 'lucide-react';
import { MyOpportunity } from '../hooks/useReinforcementOpportunity';
import { AnnouncedVacancy, useWithdrawAnnouncement } from '../hooks/useAnnouncedVacancies';
import { useAcceptOpportunityAction } from '../hooks/useAcceptOpportunityAction';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';

/** Anúncio já resolvido para exibição: a RPC devolve `stationId`, não o nome. */
export interface AnnouncedVacancyView extends AnnouncedVacancy {
    /** Nome do posto, ou null quando o anúncio cobre o turno inteiro. */
    stationLabel?: string | null;
}

interface ReinforcementOpportunityCardBadgeProps {
    /** Oportunidades desta vaga (data + turno) divulgadas para o usuário atual. */
    opportunities: MyOpportunity[];
    /** Anúncios ativos desta vaga — visão de quem gerencia a escala. */
    announced?: AnnouncedVacancyView[];
    /** MANAGE_SCHEDULE: mostra o estado do anúncio e o botão de remover. */
    canManage?: boolean;
    sectorId: string;
    dataFormatada: string;
    nomeTurno: string;
}

/**
 * Faixa dentro do card da Lista de Reforços, para a pessoa que recebeu a
 * divulgação daquela vaga.
 *
 * Não busca nada: recebe a oportunidade já carregada por
 * `useMyReinforcementOpportunities`. Uma consulta por card, com 82 cards na tela,
 * seria 82 requisições.
 */
const ReinforcementOpportunityCardBadge: React.FC<ReinforcementOpportunityCardBadgeProps> = ({
    opportunities, announced = [], canManage = false, sectorId, dataFormatada, nomeTurno,
}) => {
    const { executar, isPending } = useAcceptOpportunityAction(sectorId);
    const remover = useWithdrawAnnouncement(sectorId);
    const toast = useToast();
    const confirm = useConfirm();

    const handleRemover = async (vaga: AnnouncedVacancyView) => {
        const ok = await confirm({
            title: 'Remover anúncio',
            message:
                `${dataFormatada} · ${nomeTurno}` +
                (vaga.stationLabel ? ` · ${vaga.stationLabel}` : '') + `\n\n` +
                `A vaga deixa de aparecer para quem foi avisado, e ninguém mais consegue assumi-la.\n\n` +
                (vaga.assumidoPor
                    ? `${vaga.assumidoPor} já assumiu — o registro permanece. Para desfazer, remova o ` +
                      `reforço pelo Quadro Diário.\n\n`
                    : '') +
                `As pessoas não são avisadas da remoção.`,
            confirmLabel: 'Remover anúncio',
            isDanger: true,
        });
        if (!ok) return;

        try {
            const r = await remover.mutateAsync(vaga.tag);
            if (!r.ok) {
                toast.error(`Não foi possível remover: ${r.reason}`);
            } else if (!r.retiradas) {
                // A RPC responde `ok` por ter rodado, não por ter mudado algo.
                // Zero linhas = a tag não casou com nenhum anúncio ativo, e
                // celebrar isso deixa o anúncio no ar sem ninguém perceber.
                toast.info('Nenhum anúncio ativo para esta vaga — nada foi alterado.');
            } else {
                toast.success('Anúncio removido.');
            }
        } catch (err: any) {
            toast.error(`Erro ao remover: ${err.message}`);
        }
    };

    // A faixa do gestor e a do empregado coexistem: a mesma pessoa pode ter
    // divulgado a vaga e ser candidata a ela.
    // Uma linha por anúncio: a mesma data e turno podem ter o anúncio do turno
    // inteiro (feito aqui) e o de um posto específico (feito pelo Quadro Diário).
    // Mostrar só o primeiro esconderia um anúncio que segue no ar.
    const faixaGestor = canManage && announced.length > 0 ? (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex flex-col gap-2">
            {announced.map(vaga => (
                <div key={vaga.tag} className="flex flex-wrap items-center gap-2">
                    <Megaphone size={15} className="text-slate-500 shrink-0" />
                    <p className="text-[11px] text-slate-600 flex-1 min-w-[160px]">
                        <span className="font-bold text-slate-700">
                            {vaga.stationLabel ? `Anunciada · ${vaga.stationLabel}` : 'Anunciada · turno inteiro'}
                        </span>
                        {' · '}{vaga.avisados} avisada(s)
                        {vaga.abriram > 0 && <> · {vaga.abriram} abriu(ram)</>}
                        {vaga.assumidoPor && <> · assumida por <strong>{vaga.assumidoPor}</strong></>}
                    </p>
                    <button
                        onClick={(e) => { e.stopPropagation(); handleRemover(vaga); }}
                        disabled={remover.isPending}
                        className="flex items-center gap-1.5 bg-white border border-slate-200 hover:border-red-300 hover:text-red-600 text-slate-600 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-50"
                    >
                        {remover.isPending ? <Loader2 size={12} className="animate-spin" /> : <EyeOff size={12} />}
                        Remover anúncio
                    </button>
                </div>
            ))}
        </div>
    ) : null;

    // Faixa do empregado: só existe se ele for destinatário desta vaga.
    const assumida = opportunities.find(o => o.assumidaPorMim);
    const acionaveis = opportunities.filter(o => !o.desatualizada);

    let faixaEmpregado: React.ReactNode = null;

    if (assumida) {
        faixaEmpregado = (
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 flex items-center gap-2">
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                <p className="text-xs font-bold text-emerald-900">Você assumiu este reforço</p>
            </div>
        );
    } else if (opportunities.length && !acionaveis.length) {
        // Divulgações antigas, sem grupo/duração no audience, seriam recusadas
        // pela RPC. Ainda assim é preciso renderizar algo: o filtro da lista já
        // deixou o card passar, e um card sem explicação vira "cadê o botão?".
        faixaEmpregado = (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex items-start gap-2">
                <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-px" />
                <p className="text-[11px] text-amber-800">
                    <span className="font-bold">Aviso antigo.</span> Esta divulgação é anterior a uma
                    correção do sistema e não pode ser aceita por aqui. Se a vaga ainda interessa,
                    peça à supervisão para divulgar de novo.
                </p>
            </div>
        );
    } else if (acionaveis.length) {
        const alvo = acionaveis[0];
        faixaEmpregado = (
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-2.5 flex flex-wrap items-center gap-2">
                <HandHeart size={16} className="text-amber-700 shrink-0" />
                <p className="text-xs font-bold text-amber-900 flex-1 min-w-[140px]">
                    Você foi convidado para esta vaga
                    {acionaveis.length > 1 && (
                        <span className="font-normal text-amber-700"> · {acionaveis.length} convites</span>
                    )}
                </p>
                <button
                    onClick={(e) => {
                        // A raiz do card captura o clique para selecionar a vaga.
                        e.stopPropagation();
                        executar({ messageId: alvo.messageId, dataFormatada, nomeTurno });
                    }}
                    disabled={isPending}
                    className="flex items-center gap-1.5 bg-[#007f3f] hover:bg-[#007339] text-white px-3 py-1.5 rounded-lg text-xs font-bold shadow-sm transition-colors disabled:opacity-50"
                >
                    {isPending ? <Loader2 size={13} className="animate-spin" /> : <HandHeart size={13} />}
                    Quero assumir
                </button>
            </div>
        );
    }

    if (!faixaGestor && !faixaEmpregado) return null;

    return (
        <div className="pt-2 sm:pt-3 border-t border-slate-50 flex flex-col gap-2">
            {faixaEmpregado}
            {faixaGestor}
        </div>
    );
};

export default ReinforcementOpportunityCardBadge;
