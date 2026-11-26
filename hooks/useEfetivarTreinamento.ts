import { conhecimentoSobreposto } from '../utils/conhecimentoDuplicado';
import { Employee, EmployeeRecord } from '../types';
import { useConfirm } from '../components/ConfirmProvider';
import { useProficiencyMutations } from './useProficiency';
import { getProficiencyLevel, NIVEL_OPERACIONAL, atLeast } from '../utils/proficiency';
import { planoEfetivacao, TrainingInstance } from '../utils/trainingUtils';
import { getTodayLocal } from '../utils/dateUtils';
import { logger } from '../utils/logger';

export type ResultadoEfetivacao =
    | 'cancelado'
    /** CONHECIMENTO criado; o nível já sai VO (sem avaliação VB/VE por cima, ou VO gravado agora). */
    | 'ok'
    /** CONHECIMENTO criado, mas uma avaliação VB/VE segue valendo e o VO não pôde ser gravado. */
    | 'sem_vo';

interface Params {
    employee: Employee;
    record: EmployeeRecord;
    progress: Pick<TrainingInstance, 'stationName' | 'hoursCompleted' | 'totalHours' | 'percentageCompleted'>;
    stationId?: string;
    sectorId: string;
    rotulo: string;
    /** Grava o empregado com os registros novos (fila de `handleUpdateEmployees`). */
    salvar: (atualizado: Employee) => void | Promise<void>;
}

/**
 * "Efetivar Conhecimento (VO)" de um TREINAMENTO, igual no perfil e no
 * histórico do empregado: encerra o treinamento, cria o CONHECIMENTO e — se uma
 * avaliação VB/VE do período de formação ainda valeria por cima dele — grava o
 * VO pelo mesmo caminho do Mapa de Proficiência (`useProficiencyMutations`).
 *
 * Sem o VO, o CONHECIMENTO nascia "VE": `getProficiencyLevel` deixa a
 * avaliação VB/VE mais recente valer, e o empregado efetivado continuava fora
 * da operação no mapa.
 */
export function useEfetivarTreinamento(sectorId: string, assessorName: string, podeAvaliar: boolean) {
    const confirm = useConfirm();
    const { avaliar } = useProficiencyMutations(sectorId, assessorName);

    return async ({ employee, record, progress, stationId, rotulo, salvar }: Params): Promise<ResultadoEfetivacao> => {
        const hoje = getTodayLocal();
        const { fimTreinamento, inicioConhecimento } = planoEfetivacao(record, hoje);
        const incompleto = progress.percentageCompleted < 100;
        const ok = await confirm({
            title: 'Efetivar Treinamento',
            message: `Deseja finalizar o treinamento em "${rotulo}" e criar o Conhecimento (VO) a partir de ${new Date(inicioConhecimento + 'T00:00:00').toLocaleDateString('pt-BR')}?`
                + (incompleto ? `\n\nAtenção: o treinamento registra ${progress.hoursCompleted}h de ${progress.totalHours}h.` : ''),
            confirmLabel: 'Efetivar',
            cancelLabel: 'Cancelar',
        });
        if (!ok) return 'cancelado';

        const conhecimento: EmployeeRecord = {
            id: crypto.randomUUID(),
            sectorId,
            type: 'CONHECIMENTO',
            startDate: inicioConhecimento,
            value: progress.stationName,
            details: record.details,
            comment: `Gerado automaticamente via Efetivação de Treinamento em ${new Date().toLocaleDateString('pt-BR')}.`,
            createdAt: new Date().toISOString(),
        };
        // Já há CONHECIMENTO sem fim no posto cobrindo o início: só encerra o
        // treinamento, sem criar um duplicado (ver `utils/conhecimentoDuplicado.ts`).
        const postos = stationId ? [{ id: stationId, name: progress.stationName }] : [];
        const sobreposto = conhecimentoSobreposto(employee.history.records, { value: progress.stationName, startDate: inicioConhecimento }, postos);
        const jaTem = !!sobreposto && !sobreposto.endDate;
        const atualizado: Employee = {
            ...employee,
            history: {
                ...employee.history,
                records: [
                    ...employee.history.records.map(r => r.id === record.id ? { ...r, endDate: fimTreinamento } : r),
                    ...(jaTem ? [] : [conhecimento]),
                ],
            },
        };
        await salvar(atualizado);

        const nivel = getProficiencyLevel(atualizado, progress.stationName, inicioConhecimento);
        if (!nivel || atLeast(nivel, NIVEL_OPERACIONAL)) return 'ok';
        if (!podeAvaliar) return 'sem_vo';
        try {
            await avaliar.mutateAsync({
                employee: atualizado,
                stationName: progress.stationName,
                stationId,
                level: NIVEL_OPERACIONAL,
                effectiveDate: inicioConhecimento,
                comment: 'Efetivação do treinamento',
            });
            return 'ok';
        } catch (err) {
            logger.error('Falha ao gravar VO da efetivação do treinamento', { error: String(err) });
            return 'sem_vo';
        }
    };
}
