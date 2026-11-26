import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '../components/ToastProvider';
import { useConfirm } from '../components/ConfirmProvider';
import { pushService } from '../services/PushService';
import {
    useAcceptReinforcementOpportunity, ACCEPT_REASON_LABEL, MY_OPPORTUNITIES_QUERY_KEY,
} from './useReinforcementOpportunity';

interface AceitarParams {
    messageId: string;
    /** Texto já formatado da data, para a confirmação e o aviso. */
    dataFormatada: string;
    nomeTurno: string;
    onAccepted?: () => void;
}

/**
 * Fluxo completo de assumir uma oportunidade de reforço: confirmação, chamada da
 * RPC, retorno ao usuário e aviso a quem divulgou.
 *
 * Existe como hook porque o aceite acontece em dois lugares — a faixa de quem
 * chega pela notificação e o badge dentro do card da Lista de Reforços. Duplicar
 * significaria manter dois textos de confirmação e, pior, dois pontos capazes de
 * avisar (ou esquecer de avisar) quem divulgou.
 */
export function useAcceptOpportunityAction(sectorId: string) {
    const aceitar = useAcceptReinforcementOpportunity(sectorId);
    const queryClient = useQueryClient();
    const toast = useToast();
    const confirm = useConfirm();

    const executar = async ({ messageId, dataFormatada, nomeTurno, onAccepted }: AceitarParams) => {
        const ok = await confirm({
            title: 'Assumir este reforço',
            message:
                `${dataFormatada}\n${nomeTurno}\n\n` +
                `Ao confirmar, seu reforço fica registrado neste turno.\n` +
                `O posto é definido pela supervisão ao organizar a escala — sempre um em que ` +
                `você tem conhecimento.\n\n` +
                `Se mudar de ideia depois, será preciso falar com a supervisão.`,
            confirmLabel: 'Assumir',
            cancelLabel: 'Agora não',
        });
        if (!ok) return;

        try {
            const r = await aceitar.mutateAsync(messageId);

            if (!r.ok) {
                toast.error(ACCEPT_REASON_LABEL[r.reason || ''] || 'Não foi possível assumir.');
                // A recusa costuma ser porque outra pessoa assumiu antes — recarregar
                // tira a oportunidade da lista em vez de deixar um botão morto.
                queryClient.invalidateQueries({ queryKey: [...MY_OPPORTUNITIES_QUERY_KEY, sectorId] });
                return;
            }

            toast.success('Pronto! Seu reforço está registrado.');

            // Avisa quem divulgou: é quem espera a resposta e quem tem permissão
            // para posicionar a pessoa rodando a alocação automática.
            if (r.divulgadoPorEmployeeId) {
                pushService.send({
                    sectorId,
                    employeeIds: [r.divulgadoPorEmployeeId],
                    eventType: 'REINFORCEMENT_ACCEPTED',
                    title: '✅ Oportunidade assumida',
                    body:
                        `${dataFormatada} · ${nomeTurno}\n` +
                        `Alguém assumiu o reforço. Rode a alocação automática do turno para ` +
                        `posicionar a equipe.`,
                    tag: `reforco-assumido-${messageId}`,
                });
            }

            queryClient.invalidateQueries({ queryKey: [...MY_OPPORTUNITIES_QUERY_KEY, sectorId] });
            onAccepted?.();
        } catch (err: any) {
            toast.error(`Erro ao assumir: ${err.message}`);
        }
    };

    return { executar, isPending: aceitar.isPending };
}
