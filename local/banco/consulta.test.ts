import { describe, it, expect, beforeEach } from 'vitest';
import { estado } from './estado';
import { Consulta } from './consulta';
import { chamarRpc } from './rpcs';
import { NOMES_TABELAS } from './tabelas';

const limpar = () => { for (const n of NOMES_TABELAS) estado.definirTabela(n, []); };
const ano = new Date().getFullYear();

describe('banco em memória — view de postos computada', () => {
  beforeEach(limpar);

  it('mescla a config vigente hoje no posto', async () => {
    estado.definirTabela('work_stations', [{ id: 'p1', sector_id: 's', name: 'Posto 1', type: 'SHIFT', position: 1 }]);
    estado.definirTabela('work_station_configs', [
      { id: 'c1', work_station_id: 'p1', sector_id: 's', effective_from: `${ano - 1}-01-01`, effective_until: null, min_operators: 3, required_experience_years: 2, training_duration_hours: 40 },
    ]);
    const { data } = await new Consulta('work_stations_with_current_config').select('*').eq('sector_id', 's');
    const r = (data as Array<Record<string, unknown>>)[0];
    expect([r.name, r.min_operators, r.required_experience_years, r.training_duration_hours]).toEqual(['Posto 1', 3, 2, 40]);
  });

  it('editar a tabela-base reflete na view na hora', async () => {
    estado.definirTabela('work_stations', [{ id: 'p1', sector_id: 's', name: 'Antigo', type: 'SHIFT', position: 1 }]);
    estado.definirTabela('work_station_configs', [{ id: 'c1', work_station_id: 'p1', sector_id: 's', effective_from: '2000-01-01', effective_until: null, min_operators: 1 }]);
    await new Consulta('work_stations').update({ name: 'Novo' }).eq('id', 'p1');
    const { data } = await new Consulta('work_stations_with_current_config').select('*').eq('id', 'p1');
    expect((data as Array<Record<string, unknown>>)[0].name).toBe('Novo');
  });

  it('posto sem config vigente é omitido: encerrado sem sucessora (aposentado) e ainda não iniciado', async () => {
    estado.definirTabela('work_stations', [
      { id: 'sup', sector_id: 's', name: 'SUPERVISOR', type: 'SHIFT', position: 0 },
      { id: 'vol', sector_id: 's', name: 'VOLANTE', type: 'SHIFT', position: 1 },
      { id: 'fut', sector_id: 's', name: 'FUTURO', type: 'SHIFT', position: 2 },
    ]);
    estado.definirTabela('work_station_configs', [
      { id: 'c1', work_station_id: 'sup', sector_id: 's', effective_from: '2000-01-01', effective_until: null, min_operators: 1 },
      { id: 'c2', work_station_id: 'vol', sector_id: 's', effective_from: '2000-01-01', effective_until: '2026-09-28', min_operators: 1 },
      { id: 'c3', work_station_id: 'fut', sector_id: 's', effective_from: `${ano + 2}-01-01`, effective_until: null, min_operators: 2 },
    ]);
    const { data } = await new Consulta('work_stations_with_current_config').select('*');
    expect((data as Array<Record<string, unknown>>).map(r => r.name)).toEqual(['SUPERVISOR']);
  });

  it('com duas configs vigentes, vale a de início mais recente', async () => {
    estado.definirTabela('work_stations', [{ id: 'p', sector_id: 's', name: 'P', type: 'SHIFT', position: 0 }]);
    estado.definirTabela('work_station_configs', [
      { id: 'a', work_station_id: 'p', sector_id: 's', effective_from: '2001-01-01', effective_until: null, min_operators: 2 },
      { id: 'b', work_station_id: 'p', sector_id: 's', effective_from: `${ano - 1}-01-01`, effective_until: null, min_operators: 5 },
    ]);
    const { data } = await new Consulta('work_stations_with_current_config').select('*');
    expect((data as Array<Record<string, unknown>>)[0].min_operators).toBe(5);
  });
});

describe('banco em memória — operadores', () => {
  beforeEach(limpar);

  it('.or(effective_until.is.null,effective_until.gte.<data>) — como o createWorkStationConfig', async () => {
    estado.definirTabela('work_station_configs', [
      { id: 'a', work_station_id: 'p1', effective_from: '2020-01-01', effective_until: null },
      { id: 'b', work_station_id: 'p1', effective_from: '2019-01-01', effective_until: '2019-12-31' },
      { id: 'c', work_station_id: 'p1', effective_from: '2021-01-01', effective_until: '2025-06-01' },
    ]);
    const { data } = await new Consulta('work_station_configs').select('*').eq('work_station_id', 'p1').or('effective_until.is.null,effective_until.gte.2021-06-01');
    expect((data as Array<{ id: string }>).map(r => r.id).sort()).toEqual(['a', 'c']);
  });

  it('upsert por onConflict atualiza sem duplicar e preserva o id', async () => {
    await new Consulta('permissions_config').upsert([{ sector_id: 's', role: 'EMPREGADO', permissions: ['A'] }], { onConflict: 'sector_id,role' });
    const id = ((await new Consulta('permissions_config').select('*')).data as Array<{ id: string }>)[0].id;
    await new Consulta('permissions_config').upsert([{ sector_id: 's', role: 'EMPREGADO', permissions: ['A', 'B'] }], { onConflict: 'sector_id,role' });
    const r = (await new Consulta('permissions_config').select('*')).data as Array<{ id: string; permissions: string[] }>;
    expect(r).toHaveLength(1);
    expect(r[0].id).toBe(id);
    expect(r[0].permissions).toEqual(['A', 'B']);
  });

  it('filtro JSON details->>chave e ordenação (histórico de turno)', async () => {
    estado.definirTabela('audit_logs', [
      { id: 'a', sector_id: 's', category: 'DATA', created_at: '2026-11-25T10:00:00Z', details: { date: '2026-11-25' } },
      { id: 'b', sector_id: 's', category: 'DATA', created_at: '2026-11-25T11:00:00Z', details: { date: '2026-11-25' } },
      { id: 'c', sector_id: 's', category: 'DATA', created_at: '2026-11-24T09:00:00Z', details: { date: '2026-11-24' } },
      { id: 'd', sector_id: 'outro', category: 'DATA', created_at: '2026-11-25T12:00:00Z', details: { date: '2026-11-25' } },
      { id: 'e', sector_id: 's', category: 'USABILITY', created_at: '2026-11-25T13:00:00Z', details: { date: '2026-11-25' } },
    ]);
    const { data } = await new Consulta('audit_logs').select('*').eq('sector_id', 's').order('created_at', { ascending: false }).eq('category', 'DATA').eq('details->>date', '2026-11-25');
    expect((data as Array<{ id: string }>).map(r => r.id)).toEqual(['b', 'a']);
  });

  it('tabela desconhecida e operador .or desconhecido dão erro explícito (nunca resultado calado)', async () => {
    const r = await new Consulta('tabela_que_nao_existe').select('*');
    expect(r.error?.code).toBe('42P01');
    expect(() => new Consulta('employees').or('x.xx.y')).toThrow(/não suportado/);
  });
});

describe('banco em memória — created_at default', () => {
  beforeEach(limpar);

  it('insert sem created_at ganha a data de agora (DEFAULT now())', async () => {
    await new Consulta('employee_proficiency_assessments').insert({ employee_id: 'e', sector_id: 's', station_name: 'P', level: 'VS', effective_date: '2026-11-26' });
    const r = (await new Consulta('employee_proficiency_assessments').select('*')).data as Array<{ created_at: string }>;
    expect(r[0].created_at.slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
  });
  it('created_at explícito é preservado', async () => {
    await new Consulta('employee_records').insert({ id: 'x', employee_id: 'e', created_at: '2020-01-01T00:00:00Z' });
    const r = (await new Consulta('employee_records').select('*').eq('id', 'x')).data as Array<{ created_at: string }>;
    expect(r[0].created_at).toBe('2020-01-01T00:00:00Z');
  });
  it('upsert que ATUALIZA não troca o created_at existente', async () => {
    estado.definirTabela('general_settings', [{ id: 'g', sector_id: 's', created_at: '2019-05-05T00:00:00Z', ranking_days: 60 }]);
    await new Consulta('general_settings').upsert({ sector_id: 's', ranking_days: 90 }, { onConflict: 'sector_id' });
    const r = (await new Consulta('general_settings').select('*')).data as Array<{ created_at: string; ranking_days: number }>;
    expect(r).toHaveLength(1);
    expect([r[0].created_at, r[0].ranking_days]).toEqual(['2019-05-05T00:00:00Z', 90]);
  });
});

describe('banco em memória — embed aninhado (paradas)', () => {
  beforeEach(limpar);

  it('maintenance_stops embute stages → shifts/stations por FK', async () => {
    estado.definirTabela('maintenance_stops', [{ id: 'p1', sector_id: 's', name: 'P1' }, { id: 'p2', sector_id: 's', name: 'P2' }]);
    estado.definirTabela('stop_stages', [
      { id: 'e1', stop_id: 'p1', name: 'A', order: 1 }, { id: 'e2', stop_id: 'p1', name: 'B', order: 2 }, { id: 'e3', stop_id: 'p2', name: 'C', order: 1 },
    ]);
    estado.definirTabela('stop_shifts', [{ id: 't1', stage_id: 'e1', name: 'DIA' }, { id: 't2', stage_id: 'e1', name: 'NOITE' }]);
    estado.definirTabela('stop_stations', [{ id: 'q1', stage_id: 'e1', name: 'X', position: 0 }]);
    const sel = 'id, name, stages:stop_stages(id, stop_id, name, order, shifts:stop_shifts(id, name), stations:stop_stations(id, name))';
    type Stop = { id: string; stages: Array<{ id: string; shifts: Array<{ name: string }>; stations: unknown[] }> };
    const stops = (await new Consulta('maintenance_stops').select(sel).eq('sector_id', 's')).data as Stop[];
    const p1 = stops.find(s => s.id === 'p1')!;
    expect(p1.stages).toHaveLength(2);
    const e1 = p1.stages.find(e => e.id === 'e1')!;
    expect(e1.shifts.map(x => x.name).sort()).toEqual(['DIA', 'NOITE']);
    expect(e1.stations).toHaveLength(1);
    expect(p1.stages.find(e => e.id === 'e2')!.shifts).toHaveLength(0);
    expect(stops.find(s => s.id === 'p2')!.stages).toHaveLength(1);
  });

  it('select sem embed não é afetado', async () => {
    estado.definirTabela('employees', [{ id: 'a', sector_id: 's', name: 'X' }]);
    const r = (await new Consulta('employees').select('id, name, sector_id').eq('id', 'a')).data as Array<Record<string, unknown>>;
    expect([r[0].name, r[0].stages]).toEqual(['X', undefined]);
  });
});

describe('banco em memória — RPC de afinidade de posto', () => {
  beforeEach(limpar);

  it('agrupa por empregado×posto×turno, só até hoje e só status válidos, do setor pedido', () => {
    estado.definirTabela('daily_allocations', [
      { id: '1', sector_id: 's', employee_id: 'e1', station_id: 'p1', shift_name: 'DIA', status: 'NORMAL', date: `${ano - 1}-01-01` },
      { id: '2', sector_id: 's', employee_id: 'e1', station_id: 'p1', shift_name: 'DIA', status: 'EXTRA', date: `${ano - 1}-02-01` },
      { id: '3', sector_id: 's', employee_id: 'e1', station_id: 'p1', shift_name: 'DIA', status: 'FOLGA', date: `${ano - 1}-03-01` },
      { id: '4', sector_id: 's', employee_id: 'e1', station_id: 'p1', shift_name: 'DIA', status: 'NORMAL', date: `${ano + 2}-01-01` },
      { id: '5', sector_id: 'outro', employee_id: 'e1', station_id: 'p1', shift_name: 'DIA', status: 'NORMAL', date: `${ano - 1}-01-01` },
    ]);
    const r = chamarRpc('get_knowledge_allocation_summary', { p_sector_id: 's' }) as Array<Record<string, unknown>>;
    expect(r).toHaveLength(1);
    expect([r[0].alloc_count, r[0].last_date]).toEqual([2, `${ano - 1}-02-01`]);
  });

  it('RPC desconhecida dá erro explícito', () => {
    expect(() => chamarRpc('nao_existe', {})).toThrow(/não implementada/);
  });
});
