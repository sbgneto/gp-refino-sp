import { EmployeeRecord } from '../types';
import { parseRecordDetails } from './jsonUtils';

/**
 * Registro de histórico gravado duas vezes é sempre erro: o mesmo tipo, valor,
 * datas, detalhes e comentário não dizem nada a mais na segunda cópia. Em
 * 06/10/2026 havia 148 cópias exatas em produção, de três origens:
 *
 * - clique repetido em "Salvar Registro" enquanto o salvamento anterior ainda
 *   estava em andamento (cada clique gera um id novo);
 * - importação rodada duas vezes (férias do SAP, PHT/CONHECIMENTO de setor novo);
 * - permuta refeita minutos depois.
 *
 * `handleUpdateEmployees` (App.tsx) passa todo salvamento por aqui: o registro
 * NOVO (id que ainda não existe) que for cópia exata de outro do mesmo
 * empregado não é gravado. Os já existentes não são tocados — apagar cópia
 * antiga é limpeza de dado, feita à parte e conferida.
 */

/** JSON com as chaves em ordem: `{a,b}` e `{b,a}` são o mesmo detalhe. */
const canonico = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
    if (v && typeof v === 'object') {
        return `{${Object.keys(v as Record<string, unknown>).sort()
            .filter(k => (v as Record<string, unknown>)[k] !== undefined)
            .map(k => `${JSON.stringify(k)}:${canonico((v as Record<string, unknown>)[k])}`).join(',')}}`;
    }
    return JSON.stringify(v ?? null);
};

export const chaveDoRegistro = (r: EmployeeRecord): string => [
    r.type,
    r.value ?? '',
    r.startDate,
    r.endDate ?? '',
    canonico(parseRecordDetails(r.details)),
    r.comment ?? '',
].join('\u001f');

/**
 * Tira da lista os registros novos (id fora de `idsExistentes`) que repetem
 * outro registro da lista. Entre duas cópias novas, fica a primeira. Devolve a
 * MESMA lista quando não há o que tirar, para não recriar o empregado à toa
 * (a identidade dele segura o `React.memo` da grade).
 */
export const descartarRegistrosNovosDuplicados = (
    records: EmployeeRecord[],
    idsExistentes: Set<string>
): EmployeeRecord[] => {
    const vistos = new Set<string>();
    // Os existentes entram primeiro: o novo é que é a cópia.
    for (const r of records) if (idsExistentes.has(r.id)) vistos.add(chaveDoRegistro(r));

    let removeu = false;
    const resultado = records.filter(r => {
        if (idsExistentes.has(r.id)) return true;
        const chave = chaveDoRegistro(r);
        if (vistos.has(chave)) { removeu = true; return false; }
        vistos.add(chave);
        return true;
    });
    return removeu ? resultado : records;
};
