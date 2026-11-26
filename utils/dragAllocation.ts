import { DailyAllocation } from '../types';

/** As quatro faixas da grade SHIFT que participam do arraste. */
export type DragZone = 'STATION' | 'TRAINING' | 'EXTRAS' | 'AVAILABLE';

/** Origem de um arraste. `AVAILABLE` não tem alocação, por isso os campos opcionais. */
export interface DragSource {
    employeeId: string;
    zone: DragZone;
    date: string;
    shiftId: string;
    allocationId?: string;
    stationId?: string;
    position?: number;
}

/** Destino de uma solta. */
export interface DragTarget {
    zone: DragZone;
    date: string;
    shiftId: string;
    stationId?: string;
    position?: number;
}

/** Onde o empregado deslocado por uma permuta deve terminar. */
export type DisplacedOutcome =
    | { kind: 'SWAP' }
    | { kind: 'AVAILABLE' };

/** O arraste nunca cruza turnos nem dias. */
export function isSameShift(source: DragSource, target: DragTarget): boolean {
    return source.date === target.date && source.shiftId === target.shiftId;
}

/** Solta que não muda nada — deve ser ignorada antes de qualquer validação. */
export function isNoOpDrop(source: DragSource, target: DragTarget): boolean {
    if (source.zone !== target.zone) return false;
    if (source.zone === 'AVAILABLE') return true;
    if (source.zone === 'STATION') {
        return source.stationId === target.stationId && source.position === target.position;
    }
    // TRAINING e EXTRAS são faixas únicas: mesma zona já significa mesmo lugar.
    return true;
}

/**
 * Permuta recíproca (o deslocado assume o posto do arrastado) só faz sentido
 * quando o arrastado veio de um posto real. Vindo de Disponíveis, Extras ou
 * Treinamento não há posto de volta para oferecer.
 */
export function canReciprocate(source: DragSource): boolean {
    return source.zone === 'STATION' && !!source.stationId && source.position !== undefined;
}

/**
 * Monta a lista COMPLETA de alocações após um arraste, para uma única escrita.
 *
 * Deliberadamente devolve o array inteiro (e não um "patch"): o chamador faz
 * uma só chamada a onUpdateAllocations. Duas chamadas sequenciais fariam a
 * segunda ser calculada sobre um estado defasado, e uma perna da permuta
 * sobrescreveria a outra.
 *
 * Só mexe em stationId/position. status e details são copiados intactos —
 * é isso que mantém a marca de Reforço/Permuta do empregado ao mudar de posto.
 */
export function buildDragAllocations(params: {
    allocations: DailyAllocation[];
    source: DragSource;
    target: DragTarget;
    displacedAllocation?: DailyAllocation;
    displacedOutcome?: DisplacedOutcome;
    sectorId: string;
    newAllocationId: string;
}): DailyAllocation[] {
    const { allocations, source, target, displacedAllocation, displacedOutcome, sectorId, newAllocationId } = params;

    const removedIds = new Set<string>();
    if (source.allocationId) removedIds.add(source.allocationId);
    if (displacedAllocation) removedIds.add(displacedAllocation.id);

    // Duplo-booking nunca pode ser possível, mesmo que o chamador esqueça de
    // informar displacedAllocation: qualquer alocação que já ocupe o
    // posto/posição de destino é removida aqui. Quando o chamador preencheu
    // displacedAllocation corretamente essa linha já estava em removedIds —
    // o filtro é idempotente; quando ele esqueceu, é isso que fecha o buraco.
    //
    // Só se aplica a STATION: é a única faixa com posições numeradas, onde
    // duas pessoas na mesma position significam duplo-booking de verdade.
    // TREINAMENTO e EXTRAS são faixas "append-only" onde vários empregados
    // convivem por definição — não existe slot ocupado para deslocar, e o
    // chamador sempre acrescenta com position = tamanho atual da faixa. Sem
    // esse gate, todo mundo que já está na faixa compartilha o mesmo
    // stationId sintético e seria removido daqui por engano.
    const occupiesTarget = (a: DailyAllocation): boolean =>
        target.zone === 'STATION' &&
        a.date === target.date &&
        a.shiftId === target.shiftId &&
        a.stationId === target.stationId &&
        a.position === (target.position ?? 0);

    const untouched = allocations.filter(a => !removedIds.has(a.id) && !occupiesTarget(a));
    const result = [...untouched];

    // 1. O empregado arrastado.
    if (target.zone !== 'AVAILABLE') {
        const existing = source.allocationId
            ? allocations.find(a => a.id === source.allocationId)
            : undefined;

        result.push({
            ...(existing ?? {
                id: newAllocationId,
                sectorId,
                employeeId: source.employeeId,
                status: 'NORMAL' as const,
                date: target.date,
                shiftId: target.shiftId,
            }),
            id: existing?.id ?? newAllocationId,
            date: target.date,
            shiftId: target.shiftId,
            stationId: target.stationId!,
            position: target.position ?? 0,
        });
    }
    // target.zone === 'AVAILABLE' → não recria nada: estar em Disponíveis é,
    // por definição, não ter alocação neste turno (ver renderAvailableRow).

    // 2. O empregado deslocado pela permuta, se houve.
    if (displacedAllocation && displacedOutcome?.kind === 'SWAP') {
        result.push({
            ...displacedAllocation,
            stationId: source.stationId!,
            position: source.position ?? 0,
        });
    }
    // outcome 'AVAILABLE' → a alocação dele já saiu em removedIds e não volta.

    return result;
}
