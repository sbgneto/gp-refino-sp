import { EmployeeRecord } from '../types';
import { toLocalISOString } from './dateUtils';

const diaAnterior = (iso: string): string => {
    const d = new Date(iso + 'T12:00:00');
    d.setDate(d.getDate() - 1);
    return toLocalISOString(d);
};

/**
 * Registros depois de apagar `removidoId`.
 *
 * Lançar um PHT encerra o anterior na véspera (EmployeeProfile,
 * EmployeeHistoryModal). Apagar esse PHT não desfazia o encerramento: a pessoa
 * ficava com o grupo antigo terminado e nenhum grupo dali em diante — o caso
 * da CLARA, que ficou sem grupo depois de um PHT ADM lançado e apagado.
 *
 * Agora, apagado um PHT, o PHT que terminava exatamente na véspera dele é
 * reaberto: volta a terminar na véspera do PHT seguinte que sobrar, ou fica
 * sem fim. Outros registros saem sem efeito colateral.
 *
 * `reaberto` diz qual PHT voltou (para avisar e, na tela Registros, gravar).
 */
export const removerRegistro = (
    records: EmployeeRecord[],
    removidoId: string,
): { registros: EmployeeRecord[]; reaberto?: EmployeeRecord } => {
    const removido = records.find(r => r.id === removidoId);
    const registros = records.filter(r => r.id !== removidoId);
    if (!removido || removido.type !== 'PHT') return { registros };

    const vespera = diaAnterior(removido.startDate);
    const anterior = registros.find(r => r.type === 'PHT' && r.endDate === vespera);
    if (!anterior) return { registros };

    const seguinte = registros
        .filter(r => r.type === 'PHT' && r.id !== anterior.id && r.startDate > anterior.startDate)
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
    const novoFim = seguinte ? diaAnterior(seguinte.startDate) : undefined;
    if (novoFim === anterior.endDate) return { registros };

    const reaberto = { ...anterior, endDate: novoFim };
    return { registros: registros.map(r => (r.id === anterior.id ? reaberto : r)), reaberto };
};
