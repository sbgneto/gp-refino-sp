import { supabase } from '../supabase';
import { EmployeeRecord } from '../types';
import { todasAsPaginas } from './paginacaoPostgrest';
import { exigirOk } from './supabaseErro';
import { alocacoesSemCobertura, coberturaDosOutros } from './conhecimentoDuplicado';

interface PostoRef { id: string; name: string }

/**
 * Ids das alocações que saem com a exclusão de um CONHECIMENTO: as do
 * empregado no posto que nenhum outro CONHECIMENTO do mesmo posto cobre.
 * Apagar o duplicado de um conhecimento não tira ninguém da escala.
 */
export async function alocacoesQueSaemComOConhecimento(
    employeeId: string,
    records: EmployeeRecord[],
    removido: EmployeeRecord,
    postos: PostoRef[],
): Promise<string[]> {
    const posto = postos.find(p => p.id === removido.value) || postos.find(p => p.name === removido.value);
    if (!posto) return [];
    const alocacoes = await todasAsPaginas<{ id: string; date: string }>((de, ate) => supabase
        .from('daily_allocations')
        .select('id, date')
        .eq('employee_id', employeeId)
        .eq('station_id', posto.id)
        .order('date')
        .order('id')
        .range(de, ate));
    return alocacoesSemCobertura(alocacoes, coberturaDosOutros(records, removido, postos)).map(a => a.id);
}

/** Apaga as alocações por id, em lotes (a lista vai na URL). */
export async function apagarAlocacoesPorId(ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 200) {
        await exigirOk(supabase.from('daily_allocations').delete().in('id', ids.slice(i, i + 200)),
            'remover as alocações afetadas da escala');
    }
}
