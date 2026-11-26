import { useMemo } from 'react';
import { Employee } from '../types';
import { getSectorSystemIds } from '../data';
import { isEmployeeDesligadoOnDate } from '../utils/scheduleUtils';

/**
 * Filtra empregados ativos, excluindo empregados de apoio, empregados-sistema e aposentados.
 * Substitui o padrão repetido em 10+ componentes:
 *   employees.filter(emp => emp.status === 'ACTIVE' && !emp.isSupport &&
 *       emp.id !== systemIds.EMPLOYEE_SYSTEM && emp.name !== 'SYSTEM' && ...
 *       !isEmployeeRetiredOnDate(emp, date))
 */
interface ActiveEmployeesOptions {
    includeSupport?: boolean;
    includeRetired?: boolean;
    skipSystemExclusion?: boolean;
}

/**
 * Versão sem hook, para quem precisa filtrar numa data que só se conhece em
 * tempo de execução — o hook prende a data ao render.
 *
 * `dateStr` vazio faz o corte de aposentadoria não valer (toda comparação com
 * '' é falsa), então quem chama precisa passar uma data de verdade.
 */
export function filterActiveEmployees(
    employees: Employee[],
    sectorId: string,
    dateStr: string,
    options?: ActiveEmployeesOptions
): Employee[] {
    const systemIds = options?.skipSystemExclusion ? null : getSectorSystemIds(sectorId);

    return employees.filter(emp => {
        if (emp.status !== 'ACTIVE') return false;
        if (!options?.includeSupport && emp.isSupport) return false;
        if (systemIds && (
            emp.id === systemIds.EMPLOYEE_SYSTEM ||
            emp.name === 'SYSTEM' ||
            emp.shortName === 'SYS' ||
            emp.shortName === 'SYSTEM'
        )) return false;
        // Aposentado e inativação programada que já vale na data saem igual.
        if (!options?.includeRetired && isEmployeeDesligadoOnDate(emp, dateStr)) return false;
        return true;
    });
}

export function useActiveEmployees(
    employees: Employee[],
    sectorId: string,
    dateStr: string,
    options?: ActiveEmployeesOptions
): Employee[] {
    return useMemo(
        () => filterActiveEmployees(employees, sectorId, dateStr, options),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [employees, sectorId, dateStr, options?.includeSupport, options?.includeRetired, options?.skipSystemExclusion],
    );
}
