import { DailyAllocation, Employee, ShiftConfig, ShiftCycle, StopAllocation, WorkStationConfig, WorkStationWithConfig } from '../types';
import { autoAllocateMonth } from './autoAllocation';
import { toLocalISOString } from './dateUtils';
import { getReforcoNoTurno } from './scheduleUtils';

/**
 * Inicialização mensal da escala: a conta que o botão "Inicialização Mensal"
 * (DailySchedule) e a inicialização automática
 * (`components/InicializacaoMensalAutomatica.tsx`) fazem igual.
 *
 * A automática roda quando hoje + `max_days_future_reinforcement` entra num mês
 * novo — o mês que acabou de abrir para reforços e permutas.
 */

/** Prazo usado quando o setor não tem `max_days_future_reinforcement` (igual ao resto do app). */
export const PRAZO_PADRAO_DIAS = 30;

export interface MesAlvo {
    year: number;
    /** 0–11, como `Date` e `autoAllocateMonth`. */
    month: number;
    /** Primeiro dia (YYYY-MM-DD) — também a chave de `monthly_init_runs.month`. */
    inicio: string;
    /** Último dia (YYYY-MM-DD). */
    fim: string;
}

export const mesDe = (year: number, month: number): MesAlvo => ({
    year: new Date(year, month, 1).getFullYear(),
    month: new Date(year, month, 1).getMonth(),
    inicio: toLocalISOString(new Date(year, month, 1)),
    fim: toLocalISOString(new Date(year, month + 1, 0)),
});

/**
 * O mês que contém hoje + N dias. Na DC (N = 90), em 03/11/2026 é fevereiro de
 * 2027 — o dia em que 01/02 entra no prazo. A semeadura da migração
 * (`sql/archive/migration_inicializacao_mensal_automatica.sql`) fez a mesma conta em SQL.
 */
export const mesAlvo = (hoje: string, maxDias: number | null | undefined): MesAlvo => {
    const prazo = maxDias || PRAZO_PADRAO_DIAS;
    const d = new Date(hoje + 'T12:00:00');
    d.setDate(d.getDate() + prazo);
    return mesDe(d.getFullYear(), d.getMonth());
};

/** Dia em que o mês seguinte ao alvo de hoje entra no prazo (para a tela de Configurações). */
export const proximaVirada = (hoje: string, maxDias: number | null | undefined): { mes: MesAlvo; data: string } => {
    const atual = mesAlvo(hoje, maxDias);
    const mes = mesDe(atual.year, atual.month + 1);
    const d = new Date(mes.inicio + 'T12:00:00');
    d.setDate(d.getDate() - (maxDias || PRAZO_PADRAO_DIAS));
    return { mes, data: toLocalISOString(d) };
};

export interface CondicoesAutomatica {
    habilitado: boolean | undefined;
    /** `useSettings` não leu a linha do setor: o `habilitado` é o padrão, não o setor. */
    settingsRowMissing: boolean;
    podeMontarEscala: boolean;
    simulando: boolean;
    online: boolean;
}

export const podeInicializarAutomaticamente = (c: CondicoesAutomatica): boolean =>
    c.habilitado === true && !c.settingsRowMissing && c.podeMontarEscala && !c.simulando && c.online;

export interface EntradaInicializacao {
    mes: MesAlvo;
    /** "Limpar e Iniciar": tira as alocações do mês antes de montar. */
    limpar: boolean;
    /**
     * Na limpeza, mantém quem está no turno por REFORÇO ou PERMUTA. A automática
     * liga: se ela rodar com atraso, os primeiros dias do mês já estão dentro do
     * prazo de reforço/permuta, e apagar a alocação deixaria o registro sem posto.
     */
    preservarReforcos?: boolean;
    alocacoes: DailyAllocation[];
    /** Empregados ativos (para a escala) — `filterActiveEmployees`. */
    empregados: Employee[];
    /** Todos os empregados do setor, para achar o REFORCO de quem está alocado. */
    todosEmpregados?: Employee[];
    workStations: WorkStationWithConfig[];
    shiftCycles: ShiftCycle[];
    shifts: ShiftConfig[];
    stopAllocations: StopAllocation[];
    stationReleaseMarkerId: string;
    workStationConfigs?: WorkStationConfig[];
    onProgress?: (day: number, total: number) => void;
}

export interface ResultadoInicializacao {
    /** Alocações que continuam (a base que `autoAllocateMonth` recebeu). */
    base: DailyAllocation[];
    /** Ids das alocações do mês tiradas pela limpeza. */
    removidas: string[];
    novas: DailyAllocation[];
}

/** A alocação sai na limpeza do mês? */
export const saiNaLimpeza = (
    a: DailyAllocation,
    mes: MesAlvo,
    stationReleaseMarkerId: string,
    preservarReforcos: boolean,
    empregadosPorId: Map<string, Employee>,
): boolean => {
    if (a.date < mes.inicio || a.date > mes.fim) return false;
    if (a.stationId === stationReleaseMarkerId) return false;
    if (!preservarReforcos) return true;
    if (a.status === 'EXTRA' || a.status === 'PERMUTA') return false;
    return !getReforcoNoTurno(empregadosPorId.get(a.employeeId)?.history?.records, a.date, a.shiftId);
};

export const montarInicializacaoMensal = (e: EntradaInicializacao): ResultadoInicializacao => {
    const removidas: string[] = [];
    // Sem `limpar`, `base` é o próprio array recebido (no botão, o da query do
    // TanStack). Seguro porque `autoAllocateMonth` copia na entrada — os índices
    // em WeakMap de `scheduleUtils` assumem que esses arrays nunca mudam no lugar.
    let base = e.alocacoes;
    if (e.limpar) {
        const porId = new Map((e.todosEmpregados || e.empregados).map(emp => [emp.id, emp]));
        base = e.alocacoes.filter(a => {
            const sai = saiNaLimpeza(a, e.mes, e.stationReleaseMarkerId, !!e.preservarReforcos, porId);
            if (sai) removidas.push(a.id);
            return !sai;
        });
    }

    const novas = autoAllocateMonth(
        e.mes.year,
        e.mes.month,
        e.empregados,
        e.workStations,
        e.shiftCycles,
        e.shifts,
        base,
        e.stopAllocations,
        e.onProgress,
        undefined,
        e.workStationConfigs,
    );

    return { base, removidas, novas };
};
