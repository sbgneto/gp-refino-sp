import React, { useState } from 'react';
import { HandHeart, Loader2, CheckCircle2, XCircle, Info, AlertTriangle } from 'lucide-react';
import { ShiftConfig, WorkStation } from '../types';
import { useReinforcementOpportunity } from '../hooks/useReinforcementOpportunity';
import { useAcceptOpportunityAction } from '../hooks/useAcceptOpportunityAction';

interface ReinforcementOpportunityAcceptProps {
    /** id da mensagem de oportunidade, vindo de `?op=` na URL da notificação. */
    messageId: string | null;
    sectorId: string;
    shifts: ShiftConfig[];
    stations: WorkStation[];
    onAccepted?: () => void;
}

/**
 * Faixa de aceite de uma oportunidade de reforço, para o empregado que a recebeu.
 *
 * Aparece na Lista de Reforços quando a pessoa chega pela notificação. É o único
 * caminho pelo qual um empregado sem MANAGE_SCHEDULE consegue entrar na escala —
 * e ele passa inteiramente pela RPC `accept_reinforcement_opportunity`, que
 * valida e serializa os aceites concorrentes no servidor.
 */
const ReinforcementOpportunityAccept: React.FC<ReinforcementOpportunityAcceptProps> = ({
    messageId, sectorId, shifts, stations, onAccepted,
}) => {
    const { data: oportunidade, isLoading } = useReinforcementOpportunity(messageId);
    const aceitar = useAcceptOpportunityAction(sectorId);
    const [dispensado, setDispensado] = useState(false);

    if (!messageId || dispensado) return null;
    if (isLoading) {
        return (
            <div className="mb-3 bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-2 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" /> Carregando a oportunidade…
            </div>
        );
    }
    // Sem dados = a pessoa não é destinatária desta oportunidade, ou ela sumiu.
    // Não vale explicar o motivo: seria revelar a existência de algo que não é dela.
    if (!oportunidade) return null;

    const nomeTurno = shifts.find(s => s.id === oportunidade.shiftId)?.name || oportunidade.shiftId;
    const nomePosto = stations.find(s => s.id === oportunidade.stationId)?.name || 'Posto';
    const dataFormatada = new Date(oportunidade.date + 'T00:00:00')
        .toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });

    if (oportunidade.assumidaPorMim) {
        return (
            <div className="mb-3 bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-start gap-3">
                <CheckCircle2 size={20} className="text-emerald-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                    <p className="font-bold text-emerald-900">Reforço confirmado</p>
                    <p className="text-sm text-emerald-800">
                        {dataFormatada} · {nomeTurno} · {nomePosto}
                    </p>
                    <p className="text-xs text-emerald-700 mt-1">
                        Seu reforço está registrado. A supervisão define o posto ao organizar o
                        turno — você só é colocado em posto que tem conhecimento.
                    </p>
                </div>
            </div>
        );
    }

    // A supervisão retirou o anúncio. Vem antes de `ocupada` porque é a
    // explicação mais precisa: a vaga pode continuar aberta, o que saiu do ar foi
    // o convite.
    //
    // Este estado existe porque a notificação sobrevive à retirada — ela já está
    // no aparelho. Sem esta faixa, a pessoa abria a tela, via o botão e só
    // descobria no toque; oferecer o que o servidor vai recusar é o que se quer
    // evitar.
    if (oportunidade.anuncioRemovido) {
        return (
            <div className="mb-3 bg-slate-50 border border-slate-200 rounded-xl p-4 flex items-start gap-3">
                <XCircle size={20} className="text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                    <p className="font-bold text-slate-700">Este anúncio não está mais no ar</p>
                    <p className="text-sm text-slate-500">
                        {dataFormatada} · {nomeTurno}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                        A supervisão retirou a divulgação desta vaga. Se ela voltar a ser
                        anunciada, você será avisado de novo.
                    </p>
                </div>
                <button onClick={() => setDispensado(true)}
                    className="text-xs text-slate-400 hover:text-slate-600 transition-colors shrink-0">
                    Fechar
                </button>
            </div>
        );
    }

    // Divulgada antes da correção de posição: o servidor não consegue avaliar a
    // vaga, e o aceite falharia. Melhor dizer isso do que oferecer um botão que
    // não funciona.
    if (oportunidade.desatualizada) {
        return (
            <div className="mb-3 bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
                <AlertTriangle size={20} className="text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                    <p className="font-bold text-amber-900">Aviso antigo</p>
                    <p className="text-sm text-amber-800">
                        {dataFormatada} · {nomeTurno} · {nomePosto}
                    </p>
                    <p className="text-xs text-amber-700 mt-1">
                        Este aviso é anterior a uma correção do sistema e não pode mais ser aceito
                        por aqui. Se a vaga ainda existir, peça à supervisão para divulgar de novo.
                    </p>
                </div>
                <button onClick={() => setDispensado(true)}
                    className="text-xs text-amber-600 hover:text-amber-800 transition-colors shrink-0">
                    Fechar
                </button>
            </div>
        );
    }

    if (oportunidade.ocupada) {
        return (
            <div className="mb-3 bg-slate-50 border border-slate-200 rounded-xl p-4 flex items-start gap-3">
                <XCircle size={20} className="text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                    <p className="font-bold text-slate-700">Esta vaga já foi preenchida</p>
                    <p className="text-sm text-slate-500">
                        {dataFormatada} · {nomeTurno} · {nomePosto}
                    </p>
                </div>
                <button onClick={() => setDispensado(true)}
                    className="text-xs text-slate-400 hover:text-slate-600 transition-colors shrink-0">
                    Fechar
                </button>
            </div>
        );
    }

    const handleAceitar = () => aceitar.executar({
        messageId: oportunidade.messageId,
        dataFormatada,
        nomeTurno,
        onAccepted,
    });

    return (
        <div className="mb-3 bg-amber-50 border-2 border-amber-300 rounded-xl p-4 animate-in fade-in slide-in-from-top-2 duration-300">
            <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                    <HandHeart size={20} />
                </div>
                <div className="min-w-0 flex-1">
                    <p className="font-bold text-slate-800">Oportunidade de reforço</p>
                    <p className="text-sm text-slate-700 capitalize">
                        {dataFormatada} · {nomeTurno}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                        O posto é definido pela supervisão ao organizar o turno.
                    </p>

                    <div className="flex flex-wrap items-center gap-2 mt-3">
                        <button
                            onClick={handleAceitar}
                            disabled={aceitar.isPending}
                            className="flex items-center gap-2 bg-[#007f3f] hover:bg-[#007339] text-white px-4 py-2 rounded-lg text-sm font-bold shadow-sm transition-colors disabled:opacity-50"
                        >
                            {aceitar.isPending ? <Loader2 size={15} className="animate-spin" /> : <HandHeart size={15} />}
                            Quero assumir
                        </button>
                        <button
                            onClick={() => setDispensado(true)}
                            disabled={aceitar.isPending}
                            className="text-sm text-slate-500 hover:text-slate-700 px-3 py-2 transition-colors disabled:opacity-50"
                        >
                            Agora não
                        </button>
                    </div>

                    <p className="flex items-start gap-1.5 text-[11px] text-slate-500 mt-2.5">
                        <Info size={12} className="shrink-0 mt-0.5" />
                        Assumir é voluntário. Outras pessoas também foram avisadas — vale de quem
                        confirmar primeiro.
                    </p>
                </div>
            </div>
        </div>
    );
};

export default ReinforcementOpportunityAccept;
