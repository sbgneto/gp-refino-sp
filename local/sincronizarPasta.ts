/**
 * Compartilhamento pela pasta (modelo um-editor): o editor grava o retrato
 * (`dados.json`) e a trava (`trava.json`); os demais leem. Como só um edita por
 * vez (garantido pelo lease), não há fusão — o arquivo do editor é a verdade.
 */
import { HandlePasta, lerArquivo, gravarArquivo, apagarArquivo } from './pasta';
import { ArmazemTrava, Trava } from './trava';
import { estado, Linha } from './banco/estado';
import { linhasDaViewDePostos } from './banco/consulta';
import { importarSnapshot, Snapshot, MetaPessoal } from './snapshot';

const ARQ_DADOS = 'dados.json';
const ARQ_TRAVA = 'trava.json';

/** Lease na pasta: torna a trava de edição real entre pessoas diferentes. */
export function armazemPasta(h: HandlePasta): ArmazemTrava {
  return {
    async ler() {
      const r = await lerArquivo(h, ARQ_TRAVA);
      if (!r) return null;
      try { return JSON.parse(r.texto) as Trava; } catch { return null; }
    },
    async gravar(t) { await gravarArquivo(h, ARQ_TRAVA, JSON.stringify(t)); },
    async limpar() { await apagarArquivo(h, ARQ_TRAVA); },
  };
}

/** Monta o retrato (Snapshot) a partir do banco em memória + meta. */
export function snapshotAtual(meta: MetaPessoal): Snapshot {
  const registrosPorEmp = new Map<string, Linha[]>();
  for (const r of estado.tabela('employee_records')) {
    const lista = registrosPorEmp.get(r.employee_id as string) ?? [];
    lista.push(r);
    registrosPorEmp.set(r.employee_id as string, lista);
  }
  // Tabelas de config cruas (as mesmas que o import carrega e os hooks leem).
  const configTables = {
    shift_cycles: estado.tabela('shift_cycles'),
    general_settings: estado.tabela('general_settings'),
    absence_types: estado.tabela('absence_types'),
    assignment_types: estado.tabela('assignment_types'),
    vacation_rules: estado.tabela('vacation_rules'),
    reinforcement_justifications: estado.tabela('reinforcement_justifications'),
    work_station_configs: estado.tabela('work_station_configs'),
    // Tabela-base COMPLETA (inclui postos aposentados, sem config vigente), para
    // o reimport não perder nenhum posto — a view é filtrada por vigência.
    work_stations: estado.tabela('work_stations'),
    // VIEW computada (ver consulta.ts): só os postos com config vigente.
    work_stations_with_current_config: linhasDaViewDePostos(),
    rankings: estado.tabela('rankings'),
    ranking_entries: estado.tabela('ranking_entries'),
    // Paradas de manutenção (criadas offline persistem na pasta/biblioteca).
    maintenance_stops: estado.tabela('maintenance_stops'),
    stop_stages: estado.tabela('stop_stages'),
    stop_shifts: estado.tabela('stop_shifts'),
    stop_stations: estado.tabela('stop_stations'),
    stop_allocations: estado.tabela('stop_allocations'),
    // Auditoria fica FORA do dados.json: arquivo próprio (gp-pessoal-auditoria*).
  };
  return {
    formato: 'gp-pessoal/v1',
    geradoEm: meta.geradoEm,
    setor: { id: meta.setorId, name: meta.setorNome },
    general_settings: meta.general_settings,
    extraHolidays: meta.extraHolidays,
    config: meta.config,
    configTables,
    // Matriz papel→permissões, para a edição de permissões persistir na pasta/biblioteca.
    permissions_config: estado.tabela('permissions_config'),
    employees: estado.tabela('employees').map(e => ({
      ...e,
      role: meta.papeis?.[e.id as string],
      employee_records: registrosPorEmp.get(e.id as string) ?? [],
    })),
    proficiency: estado.tabela('employee_proficiency_assessments'),
    instructors: estado.tabela('employee_instructors'),
    allocations: estado.tabela('daily_allocations'),
  };
}

/** O editor grava o retrato atual na pasta. */
export async function salvarDados(h: HandlePasta, meta: MetaPessoal): Promise<void> {
  await gravarArquivo(h, ARQ_DADOS, JSON.stringify(snapshotAtual(meta)));
}

/** Lê o retrato da pasta (ou null se ainda não existe). */
export async function lerDados(h: HandlePasta): Promise<{ snapshot: Snapshot; modificado: number } | null> {
  const r = await lerArquivo(h, ARQ_DADOS);
  if (!r) return null;
  try { return { snapshot: JSON.parse(r.texto) as Snapshot, modificado: r.modificado }; }
  catch { return null; }
}

/** Carrega o retrato da pasta para o banco em memória. Devolve o meta resultante. */
export async function carregarDaPasta(h: HandlePasta): Promise<MetaPessoal | null> {
  const d = await lerDados(h);
  if (!d) return null;
  return importarSnapshot(d.snapshot);
}
