import { describe, it, expect, vi } from 'vitest';

vi.mock('../supabase', () => ({ supabase: {} }));
import { DailyAllocation, Employee, EmployeeRecord, ReinforcementApplication, ShiftCycle } from '../types';
import { ReinforcementNeed } from './reinforcementUtils';
import {
    ContextoCandidatura, STATUS_CANDIDATURA, exigeLiberacao, lerModoCandidatura, modoCandidatura, candidaturaExpirada, candidaturasPorVaga, justificativaPadrao,
    mensagemDoMotivoCandidatura, mensagemParaSupervisao, motivoBaseDeInelegibilidade, motivoDeInelegibilidade, postosParaRpc, vagasParaCandidatura,
} from './candidaturaReforco';

/**
 * Candidatura a reforço 🙋🏽: o empregado só vê a vaga que pode assumir. Cada
 * regra que barra a candidatura fica fixada aqui — se uma delas sumir, o
 * empregado se candidata a algo que a supervisão não consegue autorizar.
 *
 * O G5 não está na matriz (folga sempre). Ciclo de 4 dias com base em 2026-11-12 (quinta, índice 0):
 *   dia 0: DIA G1 · NOITE G2     dia 1: DIA G3 · NOITE G4
 *   dia 2: DIA G2 · NOITE G1     dia 3: DIA G4 · NOITE G3
 * A vaga é o DIA de 12/11 (G1), com G4 de prioritário. G3 fez a NOITE de 11/11,
 * que emenda no DIA de 12/11: interstício com a própria escala.
 */
const SETOR = 's1';
const HOJE = '2026-11-11';
const DATA = '2026-11-12';

const ciclo: ShiftCycle = {
    id: 'c1', sectorId: SETOR, baseDate: DATA, cycleLength: 4,
    matrix: {
        0: { DIA: 'G1', NOITE: 'G2' }, 1: { DIA: 'G3', NOITE: 'G4' },
        2: { DIA: 'G2', NOITE: 'G1' }, 3: { DIA: 'G4', NOITE: 'G3' },
    },
    reinforcementMatrix: {}, hasReinforcement: true, groups: [],
    shiftsConfig: [
        { id: 'DIA', name: 'DIA', startTime: '07:45', duration: 12 },
        { id: 'NOITE', name: 'NOITE', startTime: '19:45', duration: 12 },
    ],
    effectiveFrom: '2020-01-01',
};
const shifts = ciclo.shiftsConfig;

const registro = (type: string, value: string, startDate: string, endDate?: string, extra: Partial<EmployeeRecord> = {}): EmployeeRecord =>
    ({ id: `${type}-${value}-${startDate}`, sectorId: SETOR, type, value, startDate, endDate, ...extra } as EmployeeRecord);

const empregado = (id: string, grupo: string, registros: EmployeeRecord[] = [], extra: Partial<Employee> = {}): Employee => ({
    id, sectorId: SETOR, name: id, shortName: id, key: id, matricula: id, status: 'ACTIVE',
    history: {
        absences: [], swaps: [], reinforcements: [],
        records: [
            registro('PHT', grupo, '2000-01-01'),
            registro('CONHECIMENTO', 'PAINEL', '2020-01-01'),
            ...registros,
        ],
    },
    ...extra,
});

const vaga = (extra: Partial<ReinforcementNeed> = {}): ReinforcementNeed => ({
    date: DATA,
    dateObj: new Date(DATA + 'T00:00:00'),
    shift: shifts[0],
    scheduledGroup: 'G1',
    reinforcementGroup: 'G4',
    vacancies: 1,
    vacancyDetails: ['PAINEL'],
    vacancyIds: ['P1'],
    usefulSkills: [{ stationId: 'P1', stationName: 'PAINEL', isDirect: true }],
    vagasInternas: 0,
    coberturaInterna: [],
    isReleased: true,
    isManual: false,
    ...extra,
});

const ctx = (extra: Partial<ContextoCandidatura> = {}): ContextoCandidatura => ({
    sectorId: SETOR,
    shifts, shiftCycles: [ciclo], shiftGroups: [],
    allocations: [], stopAllocations: [],
    hoje: HOJE,
    prazoDias: 30,
    limiteHorasExtras: 100,
    horasReforcoAdm: 8,
    ...extra,
});

const alocacao = (employeeId: string, date: string, shiftId: string): DailyAllocation => ({
    id: `${employeeId}-${date}-${shiftId}`, sectorId: SETOR, date, shiftId, stationId: 'P1', employeeId, status: 'NORMAL', position: 0,
});

describe('motivoDeInelegibilidade — quem pode se candidatar', () => {
    it('vaga liberada, com conhecimento e sem conflito, pode', () => {
        expect(motivoDeInelegibilidade(empregado('ANA', 'G4'), vaga(), ctx())).toBeNull();
    });

    it('vaga ainda não liberada barra até o grupo prioritário', () => {
        expect(motivoDeInelegibilidade(empregado('ANA', 'G4'), vaga({ isReleased: false }), ctx())).toBe('vaga_nao_liberada');
    });

    it('sem conhecimento num posto útil, não', () => {
        const semPainel = empregado('BIA', 'G4');
        semPainel.history.records = semPainel.history.records.filter(r => r.type !== 'CONHECIMENTO');
        expect(motivoDeInelegibilidade(semPainel, vaga(), ctx())).toBe('sem_conhecimento');
    });

    it('conhecimento encerrado antes da data não vale', () => {
        const e = empregado('BIA', 'G4');
        e.history.records = e.history.records.map(r => r.type === 'CONHECIMENTO' ? { ...r, endDate: '2026-11-01' } : r);
        expect(motivoDeInelegibilidade(e, vaga(), ctx())).toBe('sem_conhecimento');
    });

    it('posto que exige VS barra o VO', () => {
        const need = vaga({ usefulSkills: [{ stationId: 'P1', stationName: 'PAINEL', isDirect: true, exigeExperiente: true, anosExperiencia: 3 }] });
        const vo = empregado('CAIO', 'G4', [], { proficiency: [] });
        expect(motivoDeInelegibilidade(vo, need, ctx())).toBe('sem_conhecimento');
    });

    it('liberada, vale para qualquer grupo que não tenha conflito', () => {
        // G5 não está na matriz: folga sempre, sem turno colado.
        expect(motivoDeInelegibilidade(empregado('DANI', 'G5'), vaga(), ctx())).toBeNull();
    });

    it('o grupo escalado no turno não faz reforço nele', () => {
        expect(motivoDeInelegibilidade(empregado('EVA', 'G1'), vaga({ isReleased: true }), ctx())).toBe('proprio_grupo');
    });

    it('turno colado ao do próprio grupo (interstício da escala) barra', () => {
        expect(motivoDeInelegibilidade(empregado('FABIO', 'G3'), vaga({ isReleased: true }), ctx())).toBe('intersticio_adjacente');
    });

    it('ausência na data barra', () => {
        const e = empregado('GIL', 'G4', [registro('AUSENCIA', 'FÉRIAS', '2026-11-10', '2026-11-20')]);
        expect(motivoDeInelegibilidade(e, vaga(), ctx())).toBe('ausente_na_data');
    });

    it('FOLGA POR PERMUTA e DÉBITO curto são só do turno do próprio grupo: não barram (o banco também não)', () => {
        const folga = empregado('GUS', 'G4', [registro('AUSENCIA', 'FOLGA POR PERMUTA', DATA, DATA)]);
        expect(motivoDeInelegibilidade(folga, vaga(), ctx())).toBeNull();
        const debito = empregado('GUI', 'G4', [registro('AUSENCIA', 'DÉBITO DE HORAS', DATA, DATA, { details: JSON.stringify({ duration: 2 }) })]);
        expect(motivoDeInelegibilidade(debito, vaga(), ctx())).toBeNull();
    });

    it('reforço já lançado na data barra', () => {
        const e = empregado('HUGO', 'G4', [registro('REFORCO', 'REFORCO', DATA, DATA)]);
        expect(motivoDeInelegibilidade(e, vaga(), ctx())).toBe('ja_tem_reforco');
    });

    it('já escalado no turno barra', () => {
        const c = ctx({ allocations: [alocacao('IVO', DATA, 'DIA')] });
        expect(motivoDeInelegibilidade(empregado('IVO', 'G4'), vaga(), c)).toBe('ja_escalado_no_turno');
    });

    it('data passada, fora do prazo e vaga já fechada barram', () => {
        const e = empregado('JOAO', 'G4');
        expect(motivoDeInelegibilidade(e, vaga(), ctx({ hoje: '2026-11-13' }))).toBe('data_passada');
        expect(motivoDeInelegibilidade(e, vaga(), ctx({ prazoDias: 0 }))).toBe('fora_do_prazo');
        expect(motivoDeInelegibilidade(e, vaga({ vacancies: 0 }), ctx())).toBe('sem_vaga');
    });

    it('inativo, apoio e sistema não se candidatam', () => {
        expect(motivoDeInelegibilidade(empregado('K', 'G4', [], { status: 'INACTIVE' }), vaga(), ctx())).toBe('inativo');
        expect(motivoDeInelegibilidade(empregado('L', 'G4', [], { isSupport: true }), vaga(), ctx())).toBe('inativo');
    });

    it('ADM só em dia não útil (12/11/2026 é quinta)', () => {
        expect(motivoDeInelegibilidade(empregado('MIA', 'ADM'), vaga({ isReleased: true }), ctx())).toBe('adm_dia_util');
        const sabado = '2026-11-14';
        const need = vaga({ isReleased: true, date: sabado, dateObj: new Date(sabado + 'T00:00:00'), scheduledGroup: 'G2' });
        expect(motivoDeInelegibilidade(empregado('MIA', 'ADM'), need, ctx())).toBeNull();
    });

    it('geraria o 7º dia consecutivo: barra', () => {
        // Seis dias seguidos de DIA antes da vaga (06 a 11/11).
        const dias = ['2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11'];
        const c = ctx({ allocations: dias.map(d => alocacao('NINA', d, 'DIA')) });
        expect(motivoDeInelegibilidade(empregado('NINA', 'G4'), vaga(), c)).toBe('setimo_dia');
    });

    it('menos de 11h de descanso com outro turno já escalado: barra', () => {
        // NOITE de 11/11 alocada (fora da escala do G4): termina 07:45, quando a vaga começa.
        const c = ctx({ allocations: [alocacao('OTO', '2026-11-11', 'NOITE')] });
        expect(motivoDeInelegibilidade(empregado('OTO', 'G4'), vaga(), c)).toBe('intersticio');
    });

    it('passaria do limite mensal de horas extras: barra', () => {
        expect(motivoDeInelegibilidade(empregado('PIA', 'G4'), vaga(), ctx({ limiteHorasExtras: 10 }))).toBe('horas_extras');
        expect(motivoDeInelegibilidade(empregado('PIA', 'G4'), vaga(), ctx({ limiteHorasExtras: 0 }))).toBeNull();
    });
});

/**
 * O grupo das regras é o EFETIVO (PHTT vigente, senão PHT), como no
 * AllocationModal. Caso real: SILVIO, PHT G3 em PHTT ADM — só o sábado DIA
 * cabe sem 7º dia nem interstício.
 */
describe('grupo efetivo: PHTT para o ADM, PHTT para outro grupo e escala normal', () => {
    const emAdm = (id: string) => empregado(id, 'G3', [registro('PHTT', 'ADM', '2026-08-27', '2027-02-28')]);
    const dia = (date: string, extra: Partial<ReinforcementNeed> = {}) =>
        vaga({ date, dateObj: new Date(date + 'T00:00:00'), ...extra });
    const noite = (date: string, extra: Partial<ReinforcementNeed> = {}) =>
        vaga({ date, dateObj: new Date(date + 'T00:00:00'), shift: shifts[1], ...extra });

    it('ADM: vaga em dia útil é barrada como "está no ADM" (não por conhecimento nem pela escala do PHT)', () => {
        expect(motivoDeInelegibilidade(emAdm('SILVIO'), dia('2026-11-16', { scheduledGroup: 'G1' }), ctx())).toBe('adm_dia_util');
    });

    it('ADM: sábado DIA cabe (seg–sex + sábado = 6 dias, e 36h até a segunda)', () => {
        expect(motivoDeInelegibilidade(emAdm('SILVIO'), dia('2026-11-14', { scheduledGroup: 'G2' }), ctx())).toBeNull();
    });

    it('ADM: sábado NOITE emenda na segunda (24h de descanso) e gera o 7º dia', () => {
        expect(motivoDeInelegibilidade(emAdm('SILVIO'), noite('2026-11-14', { scheduledGroup: 'G1' }), ctx())).toBe('setimo_dia');
    });

    it('ADM: domingo NOITE termina 07:45 e o ADM entra 08:00 — interstício', () => {
        expect(motivoDeInelegibilidade(emAdm('SILVIO'), noite('2026-11-15', { scheduledGroup: 'G3' }), ctx())).toBe('intersticio');
    });

    it('PHTT para outro grupo: vale o grupo do PHTT, não o do PHT', () => {
        const emprestado = empregado('LUIS', 'G3', [registro('PHTT', 'G4', '2026-11-01', '2026-11-30')]);
        // 12/11 DIA: colado à NOITE de 11/11 do G3 — barrava pelo PHT; com o G4, cabe.
        expect(motivoDeInelegibilidade(emprestado, vaga(), ctx())).toBeNull();
        expect(motivoDeInelegibilidade(empregado('RAUL', 'G3'), vaga(), ctx())).toBe('intersticio_adjacente');
        // 13/11 DIA (G3): colado à NOITE do G4 no mesmo dia — barra pelo PHTT.
        expect(motivoDeInelegibilidade(emprestado, dia('2026-11-13', { scheduledGroup: 'G3' }), ctx())).toBe('intersticio_adjacente');
    });

    it('escala normal (sem PHTT): o PHT é o grupo, como sempre', () => {
        expect(motivoDeInelegibilidade(empregado('ANA', 'G4'), vaga(), ctx())).toBeNull();
        expect(motivoDeInelegibilidade(empregado('EVA', 'G1'), vaga(), ctx())).toBe('proprio_grupo');
        expect(motivoDeInelegibilidade(empregado('ANA', 'G4'), dia('2026-11-16', { scheduledGroup: 'G1' }), ctx())).toBeNull();
    });

    it('filtro por nome da Lista (exigirLiberacao: false): antes da liberação, só o grupo prioritário', () => {
        const fechada = vaga({ isReleased: false, reinforcementGroup: 'G4' });
        expect(motivoDeInelegibilidade(empregado('ANA', 'G4'), fechada, ctx(), undefined, { exigirLiberacao: false })).toBeNull();
        expect(motivoDeInelegibilidade(empregado('DANI', 'G5'), fechada, ctx(), undefined, { exigirLiberacao: false })).toBe('vaga_nao_liberada');
        expect(motivoDeInelegibilidade(empregado('ANA', 'G4'), fechada, ctx())).toBe('vaga_nao_liberada');
    });
});

describe('motivoBaseDeInelegibilidade — as recusas da Lista de Reforços', () => {
    const base = { shifts, shiftCycles: [ciclo], shiftGroups: [] };

    it('não olha grupo prioritário nem regras trabalhistas (quem divulga escolhe para quem)', () => {
        expect(motivoBaseDeInelegibilidade(empregado('DANI', 'G5'), vaga(), base)).toBeNull();
    });

    it('barra o mesmo que a lista barrava: reforço na data, ausência, interjornada, conhecimento', () => {
        expect(motivoBaseDeInelegibilidade(empregado('H', 'G4', [registro('REFORCO', 'REFORCO', DATA, DATA)]), vaga(), base)).toBe('ja_tem_reforco');
        expect(motivoBaseDeInelegibilidade(empregado('G', 'G4', [registro('AUSENCIA', 'X', DATA, DATA)]), vaga(), base)).toBe('ausente_na_data');
        expect(motivoBaseDeInelegibilidade(empregado('F', 'G3'), vaga(), base)).toBe('intersticio_adjacente');
        const sem = empregado('B', 'G4');
        sem.history.records = sem.history.records.filter(r => r.type !== 'CONHECIMENTO');
        expect(motivoBaseDeInelegibilidade(sem, vaga(), base)).toBe('sem_conhecimento');
    });

    it('o treinamento ativo vale para o posto de treinamento (como na lista)', () => {
        const need = vaga({ usefulSkills: [{ stationId: 'TREINO', stationName: 'TREINAMENTO', isDirect: true }] });
        const e = empregado('T', 'G4', [registro('TREINAMENTO', 'PAINEL', '2026-11-01')]);
        expect(motivoBaseDeInelegibilidade(e, need, { ...base, stationTrainingId: 'TREINO' })).toBeNull();
    });
});

describe('vagasParaCandidatura', () => {
    it('elegíveis primeiro, com os postos que a pessoa assume; a do treinamento não conta', () => {
        const fechada = vaga({ isReleased: false });
        const treino = vaga({ date: '2026-11-16', dateObj: new Date('2026-11-16T00:00:00'),
            usefulSkills: [{ stationId: 'TREINO', stationName: 'TREINAMENTO', isDirect: true }] });
        const aberta = vaga({ date: '2026-11-20', dateObj: new Date('2026-11-20T00:00:00') });
        const e = empregado('ANA', 'G4', [registro('TREINAMENTO', 'PAINEL', '2026-11-01')]);
        const r = vagasParaCandidatura(e, [fechada, treino, aberta], ctx({ stationTrainingId: 'TREINO' }));
        expect(r.map(v => [v.need.date, v.motivo])).toEqual([
            ['2026-11-20', null],
            ['2026-11-12', 'vaga_nao_liberada'],
            ['2026-11-16', 'sem_conhecimento'],
        ]);
        expect(r[0].postos.map(p => p.stationName)).toEqual(['PAINEL']);
    });

    it('postosParaRpc manda nome e id (o CONHECIMENTO guarda o nome)', () => {
        expect(postosParaRpc(empregado('ANA', 'G4'), vaga())).toEqual(['PAINEL', 'P1']);
    });
});

describe('ordem das candidaturas', () => {
    const c = (id: string, employeeId: string, createdAt: string, extra: Partial<ReinforcementApplication> = {}): ReinforcementApplication => ({
        id, sectorId: SETOR, date: DATA, shiftId: 'DIA', employeeId, status: 'PENDENTE', createdAt, ...extra,
    });

    it('por vaga, pela hora da candidatura; só as pendentes e não expiradas', () => {
        const mapa = candidaturasPorVaga([
            c('3', 'CAIO', '2026-11-11T10:00:00Z'),
            c('1', 'ANA', '2026-11-11T08:00:00Z'),
            c('2', 'BIA', '2026-11-11T09:00:00Z', { status: 'CANCELADA' }),
            c('4', 'DANI', '2026-11-11T09:30:00Z'),
            c('5', 'EVA', '2026-11-11T07:00:00Z', { shiftId: 'NOITE' }),
            c('6', 'FABIO', '2026-11-01T07:00:00Z', { date: '2026-11-10' }),
        ], HOJE);
        expect(mapa.get(`${DATA}|DIA`)!.map(x => [x.employeeId, x.posicao])).toEqual([['ANA', 1], ['DANI', 2], ['CAIO', 3]]);
        expect(mapa.get(`${DATA}|NOITE`)!.map(x => x.posicao)).toEqual([1]);
        expect(mapa.has('2026-11-10|DIA')).toBe(false);
    });

    it('empate na hora: desempata pelo id, sempre igual', () => {
        const mapa = candidaturasPorVaga([c('b', 'B', '2026-11-11T08:00:00Z'), c('a', 'A', '2026-11-11T08:00:00Z')], HOJE);
        expect(mapa.get(`${DATA}|DIA`)!.map(x => x.id)).toEqual(['a', 'b']);
    });

    it('expirada é derivada: pendente com data passada', () => {
        expect(candidaturaExpirada({ status: 'PENDENTE', date: '2026-11-10' }, HOJE)).toBe(true);
        expect(candidaturaExpirada({ status: 'AUTORIZADA', date: '2026-11-10' }, HOJE)).toBe(false);
    });
});

describe('justificativaPadrao', () => {
    it('a do reforço remunerado lançado por último no setor, se ainda existir', () => {
        const js = [{ id: 'J1' }, { id: 'J2' }];
        const e1 = empregado('A', 'G4', [registro('REFORCO', 'REFORCO', '2026-11-01', '2026-11-01', { createdAt: '2026-11-01T10:00:00Z', details: JSON.stringify({ justification_id: 'J2' }) })]);
        const e2 = empregado('B', 'G4', [
            registro('REFORCO', 'PERMUTA', '2026-11-03', '2026-11-03', { createdAt: '2026-11-03T10:00:00Z', details: JSON.stringify({ justification_id: 'J1' }) }),
            registro('REFORCO', 'REFORCO', '2026-11-02', '2026-11-02', { createdAt: '2026-11-02T10:00:00Z', details: JSON.stringify({ justification_id: 'APAGADA' }) }),
        ]);
        expect(justificativaPadrao([e1, e2], js)).toBe('J2');
        expect(justificativaPadrao([], js)).toBe('J1');
        expect(justificativaPadrao([], [])).toBe('');
    });
});

describe('estados e mensagens', () => {
    it('status replicados no CHECK do banco', () => {
        expect(STATUS_CANDIDATURA).toEqual(['PENDENTE', 'AUTORIZADA', 'RECUSADA', 'CANCELADA']);
    });

    it('todo motivo devolvido pela RPC tem mensagem', () => {
        for (const r of ['sem_vinculo_ativo', 'vaga_nao_liberada', 'data_passada', 'fora_do_prazo', 'ja_tem_reforco', 'ausente_na_data',
            'ja_escalado_no_turno', 'sem_conhecimento', 'ja_candidatado', 'estado_invalido', 'sem_permissao', 'reforco_nao_gravado']) {
            expect(mensagemDoMotivoCandidatura(r)).not.toBe('Não foi possível concluir a operação.');
        }
        expect(mensagemDoMotivoCandidatura('xyz')).toBe('Não foi possível concluir a operação.');
    });

    it('todo motivo calculado tem texto para quem autoriza, sem falar com "você"', () => {
        for (const r of ['inativo', 'data_passada', 'fora_do_prazo', 'sem_vaga', 'ja_tem_reforco', 'ausente_na_data',
            'intersticio_adjacente', 'sem_conhecimento', 'escala_do_grupo', 'vaga_nao_liberada', 'proprio_grupo',
            'adm_dia_util', 'ja_escalado_no_turno', 'setimo_dia', 'intersticio', 'horas_extras']) {
            expect(mensagemParaSupervisao(r)).not.toMatch(/\b(você|seu|sua)\b/i);
        }
    });
});

describe('modo da candidatura no setor (Configurações)', () => {
    it('sem valor, valor desconhecido ou banco sem a coluna: desligada', () => {
        expect(modoCandidatura(undefined)).toBe('OFF');
        expect(modoCandidatura({})).toBe('OFF');
        expect(lerModoCandidatura('QUALQUER')).toBe('OFF');
        expect(modoCandidatura({ reinforcement_application_mode: 'ABERTAS' })).toBe('ABERTAS');
        expect(modoCandidatura({ reinforcement_application_mode: 'TODAS' })).toBe('TODAS');
    });

    it('ABERTAS exige vaga liberada; TODAS aceita a não liberada só para o grupo prioritário', () => {
        const fechada = vaga({ isReleased: false, reinforcementGroup: 'G4' });
        const abertas = ctx({ exigirLiberacao: exigeLiberacao('ABERTAS') });
        const todas = ctx({ exigirLiberacao: exigeLiberacao('TODAS') });
        expect(motivoDeInelegibilidade(empregado('ANA', 'G4'), fechada, abertas)).toBe('vaga_nao_liberada');
        expect(motivoDeInelegibilidade(empregado('ANA', 'G4'), fechada, todas)).toBeNull();
        expect(motivoDeInelegibilidade(empregado('DANI', 'G5'), fechada, todas)).toBe('vaga_nao_liberada');
        // Liberada, vale para qualquer grupo nos dois modos.
        expect(motivoDeInelegibilidade(empregado('DANI', 'G5'), vaga(), todas)).toBeNull();
        expect(motivoDeInelegibilidade(empregado('DANI', 'G5'), vaga(), abertas)).toBeNull();
    });

    it('o painel usa o modo do contexto (vagasParaCandidatura)', () => {
        const fechada = vaga({ isReleased: false, reinforcementGroup: 'G4' });
        expect(vagasParaCandidatura(empregado('ANA', 'G4'), [fechada], ctx({ exigirLiberacao: false }))[0].motivo).toBeNull();
        expect(vagasParaCandidatura(empregado('ANA', 'G4'), [fechada], ctx())[0].motivo).toBe('vaga_nao_liberada');
    });

    it('a razão do banco para setor desligado tem mensagem', () => {
        expect(mensagemDoMotivoCandidatura('candidatura_desativada')).toMatch(/desligada/);
    });
});
