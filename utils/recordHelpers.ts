import { EmployeeRecord } from '../types';

/**
 * Retorna o registro mais recente de um tipo específico antes de (ou na) uma data.
 * Substitui o padrão repetido:
 *   records.filter(r => r.type === TYPE && r.startDate <= date)
 *          .sort((a,b) => b.startDate.localeCompare(a.startDate))[0]
 * 
 * @param extraFilter - filtro adicional opcional (ex: r => isNaN(Number(r.value)))
 */
export function getLatestRecord(
    records: EmployeeRecord[],
    type: string,
    beforeOrOnDate?: string,
    extraFilter?: (r: EmployeeRecord) => boolean
): EmployeeRecord | undefined {
    return records
        .filter(r => r.type === type
            && (!beforeOrOnDate || r.startDate <= beforeOrOnDate)
            && (!extraFilter || extraFilter(r)))
        .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
}

/**
 * Retorna o registro ativo de um tipo em uma data (considerando startDate e endDate).
 * Substitui o padrão:
 *   records.find(r => r.type === TYPE && r.startDate <= date && (!r.endDate || r.endDate >= date))
 */
export function getActiveRecord(
    records: EmployeeRecord[],
    type: string,
    dateStr: string
): EmployeeRecord | undefined {
    return records.find(r =>
        r.type === type &&
        r.startDate <= dateStr &&
        (!r.endDate || r.endDate >= dateStr)
    );
}

/**
 * Encontra registros que se sobrepõem a um intervalo de datas.
 * Substitui o padrão repetido de validação de overlap em validationUtils.
 */
export function findOverlappingRecords(
    records: EmployeeRecord[],
    type: string,
    startDate: string,
    endDate: string,
    excludeId?: string
): EmployeeRecord[] {
    return records.filter(r => {
        if (r.type !== type) return false;
        if (excludeId && r.id === excludeId) return false;
        const rEnd = r.endDate || '9999-12-31';
        return startDate <= rEnd && endDate >= r.startDate;
    });
}
