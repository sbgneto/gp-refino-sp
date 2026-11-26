/**
 * Utilitários para gerenciar configurações versionadas de postos de trabalho.
 * 
 * Este módulo fornece funções para:
 * - Buscar configuração válida para uma data específica
 * - Criar novas versões de configuração
 * - Listar histórico de configurações
 * - Validar mudanças futuras
 */

import { supabase } from '../supabase';
import { WorkStationConfig, WorkStationWithConfig } from '../types';
import { toLocalISOString, addDays } from './dateUtils';

/**
 * Busca a configuração válida de um posto para uma data específica.
 * 
 * @param workStationId - ID do posto de trabalho
 * @param date - Data para buscar a configuração (default: hoje)
 * @returns Configuração válida ou null se não encontrada
 */
export async function getWorkStationConfig(
  workStationId: string,
  date: string = toLocalISOString(new Date())
): Promise<WorkStationConfig | null> {
  const { data, error } = await supabase
    .from('work_station_configs')
    .select('*')
    .eq('work_station_id', workStationId)
    .lte('effective_from', date)
    .or(`effective_until.is.null,effective_until.gte.${date}`)
    .order('effective_from', { ascending: false })
    .limit(1)
    .single();

  if (error && error.code !== 'PGRST116') {
    console.error('Erro ao buscar configuração do posto:', error);
    return null;
  }

  if (!data) return null;

  return {
    id: data.id,
    workStationId: data.work_station_id,
    sectorId: data.sector_id,
    effectiveFrom: data.effective_from,
    effectiveUntil: data.effective_until,
    minOperators: data.min_operators,
    requiredExperienceYears: data.required_experience_years,
    trainingDurationHours: data.training_duration_hours,
    createdAt: data.created_at,
    createdBy: data.created_by,
    comment: data.comment
  };
}

/**
 * Busca todas as configurações de um posto (histórico completo).
 * 
 * @param workStationId - ID do posto de trabalho
 * @returns Array de configurações ordenadas por data
 */
export async function getWorkStationConfigHistory(
  workStationId: string
): Promise<WorkStationConfig[]> {
  const { data, error } = await supabase
    .from('work_station_configs')
    .select('*')
    .eq('work_station_id', workStationId)
    .order('effective_from', { ascending: true });

  if (error) {
    console.error('Erro ao buscar histórico de configurações:', error);
    return [];
  }

  return data.map(d => ({
    id: d.id,
    workStationId: d.work_station_id,
    sectorId: d.sector_id,
    effectiveFrom: d.effective_from,
    effectiveUntil: d.effective_until,
    minOperators: d.min_operators,
    requiredExperienceYears: d.required_experience_years,
    trainingDurationHours: d.training_duration_hours,
    createdAt: d.created_at,
    createdBy: d.created_by,
    comment: d.comment
  }));
}

/**
 * Cria uma nova versão de configuração para um posto.
 * Automaticamente fecha a configuração anterior na data de início da nova.
 * 
 * @param config - Nova configuração (sem ID)
 * @returns Configuração criada ou null se erro
 */
export async function createWorkStationConfig(
  config: Omit<WorkStationConfig, 'id' | 'createdAt'>
): Promise<WorkStationConfig | null> {
  // Fecha qualquer configuração anterior ainda vigente na data de início da nova.
  // Isso evita conflito com a constraint de não sobreposição de vigências.
  // Setamos effective_until para o dia anterior à nova config para evitar ambiguidade
  const dayBeforeNewConfig = addDays(config.effectiveFrom, -1);
  
  const { error: closePreviousError } = await supabase
    .from('work_station_configs')
    .update({ effective_until: dayBeforeNewConfig })
    .eq('work_station_id', config.workStationId)
    .lt('effective_from', config.effectiveFrom)
    .or(`effective_until.is.null,effective_until.gte.${config.effectiveFrom}`);

  if (closePreviousError) {
    console.error('Erro ao fechar configuração anterior do posto:', closePreviousError);
    return null;
  }

  const { data, error } = await supabase
    .from('work_station_configs')
    .insert({
      work_station_id: config.workStationId,
      sector_id: config.sectorId || null,
      effective_from: config.effectiveFrom,
      effective_until: config.effectiveUntil || null,
      min_operators: config.minOperators,
      required_experience_years: config.requiredExperienceYears || 0,
      training_duration_hours: config.trainingDurationHours || 0,
      created_by: config.createdBy || null,
      comment: config.comment || null
    })
    .select()
    .single();

  if (error) {
    console.error('Erro ao criar configuração do posto:', error);
    return null;
  }

  return {
    id: data.id,
    workStationId: data.work_station_id,
    sectorId: data.sector_id,
    effectiveFrom: data.effective_from,
    effectiveUntil: data.effective_until,
    minOperators: data.min_operators,
    requiredExperienceYears: data.required_experience_years,
    trainingDurationHours: data.training_duration_hours,
    createdAt: data.created_at,
    createdBy: data.created_by,
    comment: data.comment
  };
}

/**
 * Atualiza uma configuração existente.
 * ATENÇÃO: Só deve ser usada para configurações futuras, nunca para alterar histórico!
 * 
 * @param configId - ID da configuração a atualizar
 * @param updates - Campos a atualizar
 * @returns true se sucesso, false se erro
 */
export async function updateWorkStationConfig(
  configId: string,
  updates: Partial<Omit<WorkStationConfig, 'id' | 'workStationId' | 'createdAt' | 'createdBy'>>
): Promise<boolean> {
  const updateData: any = {};

  if (updates.effectiveFrom) updateData.effective_from = updates.effectiveFrom;
  if (updates.effectiveUntil !== undefined) updateData.effective_until = updates.effectiveUntil || null;
  if (updates.minOperators !== undefined) updateData.min_operators = updates.minOperators;
  if (updates.requiredExperienceYears !== undefined) updateData.required_experience_years = updates.requiredExperienceYears || 0;
  if (updates.trainingDurationHours !== undefined) updateData.training_duration_hours = updates.trainingDurationHours || 0;
  if (updates.comment !== undefined) updateData.comment = updates.comment || null;

  const { error } = await supabase
    .from('work_station_configs')
    .update(updateData)
    .eq('id', configId);

  if (error) {
    console.error('Erro ao atualizar configuração:', error);
    return false;
  }

  return true;
}

/**
 * Deleta uma configuração.
 * ATENÇÃO: Só deve ser usada para configurações futuras que ainda não entraram em vigor!
 * 
 * @param configId - ID da configuração a deletar
 * @returns true se sucesso, false se erro
 */
export async function deleteWorkStationConfig(configId: string): Promise<boolean> {
  const { error } = await supabase
    .from('work_station_configs')
    .delete()
    .eq('id', configId);

  if (error) {
    console.error('Erro ao deletar configuração:', error);
    return false;
  }

  return true;
}

/**
 * Busca todas as configurações futuras (que ainda não entraram em vigor).
 * 
 * @param workStationId - ID do posto (opcional, se omitido busca de todos)
 * @returns Array de configurações futuras
 */
export async function getFutureConfigs(workStationId?: string): Promise<WorkStationConfig[]> {
  const today = toLocalISOString(new Date());
  let query = supabase
    .from('work_station_configs')
    .select('*')
    .gt('effective_from', today)
    .order('effective_from', { ascending: true });

  if (workStationId) {
    query = query.eq('work_station_id', workStationId);
  }

  const { data, error } = await query;

  if (error) {
    console.error('Erro ao buscar configurações futuras:', error);
    return [];
  }

  return data.map(d => ({
    id: d.id,
    workStationId: d.work_station_id,
    sectorId: d.sector_id,
    effectiveFrom: d.effective_from,
    effectiveUntil: d.effective_until,
    minOperators: d.min_operators,
    requiredExperienceYears: d.required_experience_years,
    trainingDurationHours: d.training_duration_hours,
    createdAt: d.created_at,
    createdBy: d.created_by,
    comment: d.comment
  }));
}

/**
 * Encontra, num histórico já carregado, a versão de configuração vigente para um posto
 * numa data. Entre as versões que cobrem a data, vence a de `effectiveFrom` mais recente
 * (mesmo critério de `getShiftCycleAt`). Função pura — não consulta o Supabase.
 */
export function findWorkStationConfigAt(
  configs: WorkStationConfig[],
  workStationId: string,
  dateStr: string
): WorkStationConfig | undefined {
  return configs
    .filter(c =>
      c.workStationId === workStationId &&
      c.effectiveFrom <= dateStr &&
      (!c.effectiveUntil || c.effectiveUntil >= dateStr)
    )
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
}

/**
 * Retorna os postos ativos numa data com a configuração versionada daquela data aplicada.
 *
 * Sem esse passo, cálculos sobre datas futuras acabam usando o `minOperators` da
 * configuração de HOJE (que é o que a view `work_stations_with_current_config` entrega),
 * divergindo do que a grade exibe.
 *
 * Quando `configs` vem vazio, mantém o comportamento legado: recorta apenas por
 * `startDate`/`endDate` e devolve o posto sem alteração.
 *
 * @param stations - Postos com a configuração corrente
 * @param configs - Histórico completo de configurações versionadas
 * @param dateStr - Data alvo (YYYY-MM-DD)
 */
export function resolveWorkStationsForDate(
  stations: WorkStationWithConfig[],
  configs: WorkStationConfig[] | undefined,
  dateStr: string
): WorkStationWithConfig[] {
  const dateFiltered = stations.filter(ws => {
    if (ws.startDate && dateStr < ws.startDate) return false;
    if (ws.endDate && dateStr > ws.endDate) return false;
    return true;
  });

  if (!configs || configs.length === 0) return dateFiltered;

  return dateFiltered.flatMap(ws => {
    const activeConfig = findWorkStationConfigAt(configs, ws.id, dateStr);

    // Sem versão cobrindo a data, o posto não está ativo nessa data.
    if (!activeConfig) return [];

    // `??` (e não `||`) para preservar 0 configurado de propósito; campo nulo na versão
    // mantém o valor corrente do posto, para não afastar silenciosamente a exigência de
    // conhecimento (trainingDurationHours) nem zerar a lotação mínima.
    return [{
      ...ws,
      minOperators: activeConfig.minOperators ?? ws.minOperators,
      requiredExperienceYears: activeConfig.requiredExperienceYears ?? ws.requiredExperienceYears,
      trainingDurationHours: activeConfig.trainingDurationHours ?? ws.trainingDurationHours,
      configEffectiveFrom: activeConfig.effectiveFrom,
      configEffectiveUntil: activeConfig.effectiveUntil
    }];
  });
}
