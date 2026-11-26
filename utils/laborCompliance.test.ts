import { describe, it, expect } from 'vitest';
import { sanitizeAllocations } from './validationUtils';
import {
    carimbarAutorizacao,
    nomeDoAutorizador,
    lerAutorizacao,
    descreverOcorrencia,
    intervaloDoAno,
    mesesDaOcorrencia,
    chaveTurnoPessoa,
    encontrarAlocacoesQueGeramSetimoDia,
    encontrarAlocacoesQueGeramIntersticio,
    excecoesPorMudancaDeRegistros,
    excecoesDaImportacao,
    aceitarRegistrosSemExcecao,
    autorizacaoNaData,
    ocorrenciasDoPeriodo,
    ocorrenciasHorasExtras,
    ocorrenciasIntersticio,
    ocorrenciasSetimoDia,
    alertasPreventivos,
    descreverAlerta,
    excessoDeHorasExtras,
    manterAutorizacaoDeHorasExtras,
    origemDaOcorrencia,
    faixaDeAlerta,
    DIAS_ALERTA_PREVENTIVO,
    MARGEM_DIAS_MES,
} from './laborCompliance';
import { carimbarRegistrosNovos } from './laborComplianceConfirm';
import { isNonWorkingDay, toLocalISOString } from './dateUtils';
import { calculateShiftGroup } from './scheduleUtils';
import { DailyAllocation, Employee, EmployeeRecord, ShiftCycle } from '../types';

/**
 * A regra do 7º dia apaga alocação sem erro nenhum na tela além de um aviso —
 * quando ela erra, some da escala o que o gerente acabou de autorizar, ou passa
 * o que ninguém autorizou. Por isso os casos-limite ficam fixados aqui.
 *
 * O empregado está num grupo que não existe na matriz (`GX`): o ciclo nunca o
 * escala, então todo dia de trabalho sai das alocações do próprio teste.
 */

const SETOR = '0f75065a-1dbc-40e1-b8ec-a4e0dd53fd13';
const POSTO = '9fe2500d-3b74-45ed-8223-d901d4143487';

const ciclo: ShiftCycle = {
    id: 'ciclo-1',
    sectorId: SETOR,
    baseDate: '2022-02-18',
    cycleLength: 2,
    matrix: { 0: { DIA: 'G1', NOITE: 'G2' }, 1: { DIA: 'G2', NOITE: 'G1' } },
    reinforcementMatrix: {},
    hasReinforcement: true,
    groups: [],
    shiftsConfig: [
        { id: 'DIA', name: 'DIA', startTime: '07:45', duration: 12 },
        { id: 'NOITE', name: 'NOITE', startTime: '19:45', duration: 12 },
    ],
    effectiveFrom: '2022-02-18',
};
const turnos = ciclo.shiftsConfig;

const empregado = (id: string, registros: EmployeeRecord[] = []): Employee => ({
    id,
    sectorId: SETOR,
    name: id,
    shortName: id,
    key: id,
    matricula: id,
    status: 'ACTIVE',
    history: {
        absences: [], swaps: [], reinforcements: [],
        records: [{ id: `pht-${id}`, sectorId: SETOR, type: 'PHT', value: 'GX', startDate: '2000-01-01' }, ...registros],
    },
});

const diaMais = (base: Date, n: number): string => {
    const d = new Date(base);
    d.setDate(d.getDate() + n);
    return toLocalISOString(d);
};

const hoje = new Date();
hoje.setHours(0, 0, 0, 0);

let seq = 0;
const alocacao = (employeeId: string, date: string, extra: Partial<DailyAllocation> = {}): DailyAllocation => ({
    id: `a${++seq}`,
    sectorId: SETOR,
    date,
    shiftId: 'DIA',
    stationId: POSTO,
    employeeId,
    status: 'EXTRA',
    position: 0,
    ...extra,
});

/** Seis dias seguidos de trabalho a partir de `inicio` (dias `inicio`..`inicio+5`). */
const seisDias = (employeeId: string, inicio: number): DailyAllocation[] =>
    Array.from({ length: 6 }, (_, i) => alocacao(employeeId, diaMais(hoje, inicio + i)));

const sanitizar = (lista: DailyAllocation[], anteriores: DailyAllocation[], employees: Employee[]) =>
    sanitizeAllocations(lista, employees, [ciclo], turnos, [], [], SETOR, {
        setimoDia: { chavesAnteriores: new Set(anteriores.map(chaveTurnoPessoa)), stopAllocations: [] },
    });

describe('sanitizeAllocations: 7º dia consecutivo', () => {
    const joao = empregado('JOAO');

    it('descarta a alocação nova que gera o 7º dia sem autorização', () => {
        const antes = seisDias('JOAO', 10);
        const setimo = alocacao('JOAO', diaMais(hoje, 16));

        const r = sanitizar([...antes, setimo], antes, [joao]);

        expect(r.bloqueadasSetimoDia.map(v => v.alocacao.id)).toEqual([setimo.id]);
        expect(r.bloqueadasSetimoDia[0].dias).toBe(7);
        expect(r.conflicts).toContain(setimo.id);
        expect(r.sanitizedAllocations.map(a => a.id)).not.toContain(setimo.id);
    });

    it('o 6º dia passa', () => {
        const antes = seisDias('JOAO', 10).slice(0, 5);
        const sexto = alocacao('JOAO', diaMais(hoje, 15));
        expect(sanitizar([...antes, sexto], antes, [joao]).bloqueadasSetimoDia).toEqual([]);
    });

    it('mantém a alocação com autorização gravada', () => {
        const antes = seisDias('JOAO', 10);
        const setimo = alocacao('JOAO', diaMais(hoje, 16), {
            details: carimbarAutorizacao(undefined, ['setimoDia'], { id: 'u1', name: 'GERENTE' }),
        });

        const r = sanitizar([...antes, setimo], antes, [joao]);
        expect(r.bloqueadasSetimoDia).toEqual([]);
        expect(r.sanitizedAllocations.map(a => a.id)).toContain(setimo.id);
    });

    it('aceita a autorização gravada no REFORCO da data (reforço lançado sem posto)', () => {
        const data = diaMais(hoje, 16);
        const comReforco = empregado('JOAO', [{
            id: 'r1', sectorId: SETOR, type: 'REFORCO', value: 'REFORCO', startDate: data, endDate: data,
            details: JSON.stringify(carimbarAutorizacao({ group: 'GX' }, ['setimoDia'], { id: 'u1', name: 'GERENTE' })),
        }]);
        const antes = seisDias('JOAO', 10);
        const setimo = alocacao('JOAO', data);

        expect(sanitizar([...antes, setimo], antes, [comReforco]).bloqueadasSetimoDia).toEqual([]);
    });

    it('não pune quem já trabalhava no dia: segundo turno na mesma data não acrescenta dia', () => {
        const antes = [...seisDias('JOAO', 10), alocacao('JOAO', diaMais(hoje, 16))];
        const dobra = alocacao('JOAO', diaMais(hoje, 16), { shiftId: 'NOITE' });

        expect(sanitizar([...antes, dobra], antes, [joao]).bloqueadasSetimoDia).toEqual([]);
    });

    it('não mexe no que já estava gravado, só no que é novo', () => {
        const sete = [...seisDias('JOAO', 10), alocacao('JOAO', diaMais(hoje, 16))];
        const r = sanitizar(sete, sete, [joao]);
        expect(r.bloqueadasSetimoDia).toEqual([]);
        expect(r.sanitizedAllocations).toHaveLength(7);
    });

    it('recriar a linha (id novo) de quem já estava no turno não conta como nova', () => {
        const sete = [...seisDias('JOAO', 10), alocacao('JOAO', diaMais(hoje, 16))];
        const recriada = { ...sete[6], id: 'outro-id', details: { overtimeHours: 2 } };
        const r = sanitizar([...sete.slice(0, 6), recriada], sete, [joao]);
        expect(r.bloqueadasSetimoDia).toEqual([]);
    });

    it('não checa o passado', () => {
        const antes = seisDias('JOAO', -20);
        const setimo = alocacao('JOAO', diaMais(hoje, -14));
        expect(sanitizar([...antes, setimo], antes, [joao]).bloqueadasSetimoDia).toEqual([]);
    });

    it('duas no mesmo lote: a primeira que fecha os sete sai, a seguinte é avaliada sem ela', () => {
        const antes = seisDias('JOAO', 10);
        // Dia 16 fecha sete dias; o dia 18, depois de um dia de folga, começa sequência nova.
        const d16 = alocacao('JOAO', diaMais(hoje, 16));
        const d18 = alocacao('JOAO', diaMais(hoje, 18));

        const r = sanitizar([...antes, d16, d18], antes, [joao]);
        expect(r.bloqueadasSetimoDia.map(v => v.alocacao.id)).toEqual([d16.id]);
        expect(r.sanitizedAllocations.map(a => a.id)).toContain(d18.id);
    });

    it('sem a opção, a sanitização se comporta como antes', () => {
        const antes = seisDias('JOAO', 10);
        const setimo = alocacao('JOAO', diaMais(hoje, 16));
        const r = sanitizeAllocations([...antes, setimo], [joao], [ciclo], turnos, [], [], SETOR);
        expect(r.bloqueadasSetimoDia).toEqual([]);
        expect(r.sanitizedAllocations).toHaveLength(7);
    });
});

describe('encontrarAlocacoesQueGeramSetimoDia', () => {
    it('avalia candidata que ainda não está gravada (checagem antes de salvar)', () => {
        const joao = empregado('JOAO');
        const antes = seisDias('JOAO', 10);
        const setimo = alocacao('JOAO', diaMais(hoje, 16));
        const { violacoes } = encontrarAlocacoesQueGeramSetimoDia([setimo], [...antes, setimo], {
            employeesById: new Map([[joao.id, joao]]),
            stopAllocations: [],
            shiftCycles: [ciclo],
            shifts: turnos,
            hoje: toLocalISOString(hoje),
        });
        expect(violacoes).toHaveLength(1);
    });
});

describe('ocorrenciasDoPeriodo', () => {
    // Mês fixo, longe de hoje: o relatório não depende da data corrente.
    const ANO = 2031;
    const dia = (d: number) => `${ANO}-03-${String(d).padStart(2, '0')}`;
    const entrada = (employees: Employee[], daily: DailyAllocation[], limite = 40) => ({
        employees, dailyAllocations: daily, stopAllocations: [], shiftCycles: [ciclo], shifts: turnos,
        inicio: `${ANO}-03-01`, fim: `${ANO}-03-31`, limiteHorasExtras: limite, horasReforcoAdm: 8,
    });

    it('7º dia: uma linha por sequência, com as alocações que acrescentam dia', () => {
        const ana = empregado('ANA');
        const daily = Array.from({ length: 8 }, (_, i) => alocacao('ANA', dia(10 + i)));
        const oc = ocorrenciasSetimoDia(entrada([ana], daily));
        expect(oc).toHaveLength(1);
        expect(oc[0]).toMatchObject({ tipo: 'SETIMO_DIA', data: dia(10), dataFim: dia(17), dias: 8 });
        expect(oc[0].alocacoesExtras).toHaveLength(8);
        expect(oc[0].autorizacao).toBeUndefined();
    });

    it('7º dia: sequência que cruza a virada do mês entra no mês em que termina', () => {
        const ana = empregado('ANA');
        const daily = Array.from({ length: 7 }, (_, i) => alocacao('ANA', diaMais(new Date(ANO, 1, 25), i))); // 25/02 a 03/03
        const oc = ocorrenciasSetimoDia(entrada([ana], daily));
        expect(oc).toHaveLength(1);
        expect(oc[0].data).toBe(`${ANO}-02-25`);
    });

    it('7º dia: mostra quem autorizou', () => {
        const ana = empregado('ANA');
        const daily = Array.from({ length: 7 }, (_, i) => alocacao('ANA', dia(10 + i)));
        daily[6] = { ...daily[6], details: carimbarAutorizacao(undefined, ['setimoDia'], { id: 'u1', name: 'MARIA' }) };
        expect(ocorrenciasSetimoDia(entrada([ana], daily))[0].autorizacao?.porNome).toBe('MARIA');
    });

    it('interstício: dobra emendada (0h) aparece; 12h de descanso não', () => {
        const ana = empregado('ANA');
        const dobra = [alocacao('ANA', dia(5)), alocacao('ANA', dia(5), { shiftId: 'NOITE' })];
        const oc = ocorrenciasIntersticio(entrada([ana], dobra));
        expect(oc).toHaveLength(1);
        expect(oc[0]).toMatchObject({ tipo: 'INTERSTICIO', data: dia(5), horasDescanso: 0 });

        const normal = [alocacao('ANA', dia(5)), alocacao('ANA', dia(6), { shiftId: 'NOITE' })];
        expect(ocorrenciasIntersticio(entrada([ana], normal))).toEqual([]);
    });

    it('HE: acima do limite aparece, no limite não', () => {
        const reforco = (d: number): EmployeeRecord => ({
            id: `r${d}`, sectorId: SETOR, type: 'REFORCO', value: 'REFORCO', startDate: dia(d), endDate: dia(d),
            details: JSON.stringify({ group: 'GX', duration: 12 }),
        });
        const acima = empregado('ANA', [reforco(2), reforco(9), reforco(16), reforco(23)]); // 48h
        const noLimite = empregado('BIA', [reforco(2), reforco(9)]); // 24h

        const oc = ocorrenciasHorasExtras(entrada([acima, noLimite], []));
        expect(oc).toHaveLength(1);
        expect(oc[0]).toMatchObject({ employeeId: 'ANA', horas: 48, limite: 40 });
    });

    it('junta os três tipos em ordem de data', () => {
        const ana = empregado('ANA');
        const daily = [alocacao('ANA', dia(20)), alocacao('ANA', dia(20), { shiftId: 'NOITE' })];
        const oc = ocorrenciasDoPeriodo(entrada([ana], daily));
        expect(oc.map(o => o.tipo)).toEqual(['INTERSTICIO']);
    });
});

describe('encontrarAlocacoesQueGeramSetimoDia: lote de dias seguidos', () => {
    it('um mês inteiro de uma vez: sai só o dia que fecha cada sete', () => {
        const joao = empregado('JOAO');
        const mes = Array.from({ length: 20 }, (_, i) => alocacao('JOAO', diaMais(hoje, 10 + i)));
        const r = sanitizar(mes, [], [joao]);
        // dias 1..6 ficam, o 7º sai, 8..13 ficam, o 14º sai, 15..20 ficam
        expect(r.bloqueadasSetimoDia.map(v => v.alocacao.date)).toEqual([diaMais(hoje, 16), diaMais(hoje, 23)]);
        expect(r.sanitizedAllocations).toHaveLength(18);
    });

    it('conta alocação futura que já existia', () => {
        const joao = empregado('JOAO');
        const antes = [...seisDias('JOAO', 10).slice(0, 3), ...seisDias('JOAO', 14).slice(0, 3)]; // 10-12 e 14-16
        const buraco = alocacao('JOAO', diaMais(hoje, 13));
        expect(sanitizar([...antes, buraco], antes, [joao]).bloqueadasSetimoDia.map(v => v.alocacao.id)).toEqual([buraco.id]);
    });
});

describe('descreverOcorrencia', () => {
    it('HE diz o mês em que ocorreu', () => {
        const t = descreverOcorrencia({ id: 'x', tipo: 'HORAS_EXTRAS', employeeId: 'A', data: '2026-09-01', horas: 48, limite: 44 });
        expect(t.periodo).toBe('Setembro/2026');
        expect(t.detalhe).toBe('48h de 44h (excede 4h)');
    });
});

describe('visão anual', () => {
    const ANO = 2031;
    const reforco = (data: string): EmployeeRecord => ({
        id: `r${data}`, sectorId: SETOR, type: 'REFORCO', value: 'REFORCO', startDate: data, endDate: data,
        details: JSON.stringify({ group: 'GX', duration: 12 }),
    });
    const anual = (employees: Employee[], daily: DailyAllocation[]) => {
        const { inicio, fim } = intervaloDoAno(ANO);
        return {
            employees, dailyAllocations: daily, stopAllocations: [], shiftCycles: [ciclo], shifts: turnos,
            inicio, fim, limiteHorasExtras: 40, horasReforcoAdm: 8,
        };
    };

    it('HE: uma linha por mês estourado, com o mês certo', () => {
        const dias = (m: string) => ['02', '09', '16', '23'].map(d => reforco(`${ANO}-${m}-${d}`)); // 48h no mês
        const ana = empregado('ANA', [...dias('03'), ...dias('07'), reforco(`${ANO}-05-02`)]);
        const oc = ocorrenciasHorasExtras(anual([ana], []));
        expect(oc.map(o => descreverOcorrencia(o).periodo)).toEqual([`Março/${ANO}`, `Julho/${ANO}`]);
    });

    it('7º dia que cruza a virada do mês é uma linha só no ano', () => {
        const ana = empregado('ANA');
        const daily = Array.from({ length: 9 }, (_, i) => alocacao('ANA', diaMais(new Date(ANO, 1, 25), i))); // 25/02 a 05/03
        const oc = ocorrenciasSetimoDia(anual([ana], daily));
        expect(oc).toHaveLength(1);
        expect(oc[0]).toMatchObject({ data: `${ANO}-02-25`, dataFim: `${ANO}-03-05`, dias: 9 });
        expect(mesesDaOcorrencia(oc[0], ANO)).toEqual([1, 2]);
    });

    it('mesesDaOcorrencia: ocorrência de um dia é de um mês', () => {
        expect(mesesDaOcorrencia({ data: `${ANO}-09-10` }, ANO)).toEqual([8]);
    });

    it('mesesDaOcorrencia: sequência que atravessa o ano só conta os meses do ano analisado', () => {
        // O caso do campo: 27/12/2025 a 02/01/2026 acendia "Dez" na visão de 2026.
        const virada = { data: `${ANO}-12-27`, dataFim: `${ANO + 1}-01-02` };
        expect(mesesDaOcorrencia(virada, ANO + 1)).toEqual([0]);
        expect(mesesDaOcorrencia(virada, ANO)).toEqual([11]);
    });

    it('período de sequência que atravessa o ano traz os dois anos', () => {
        const t = descreverOcorrencia({
            id: 'x', tipo: 'SETIMO_DIA', employeeId: 'A', data: `${ANO}-12-27`, dataFim: `${ANO + 1}-01-02`, dias: 7,
        });
        expect(t.periodo).toBe(`27/12/${ANO} a 02/01/${ANO + 1}`);
        const mesmoAno = descreverOcorrencia({
            id: 'y', tipo: 'SETIMO_DIA', employeeId: 'A', data: `${ANO}-02-25`, dataFim: `${ANO}-03-05`, dias: 9,
        });
        expect(mesmoAno.periodo).toBe('25/02 a 05/03');
    });
});

describe('nomeDoAutorizador — mostra o empregado, não a conta', () => {
    const empregados = new Map([['e1', { shortName: 'SILVIO', name: 'SILVIO' }]]);

    it('usa o empregado gravado no carimbo', () => {
        const a = lerAutorizacao(carimbarAutorizacao(undefined, ['horasExtras'], { id: 'u1', name: 'sbgneto', employeeId: 'e1' }))!;
        expect(a.porEmployeeId).toBe('e1');
        expect(nomeDoAutorizador(a, empregados, new Map())).toBe('SILVIO');
    });

    it('carimbo antigo, sem empregado: acha pelo vínculo da conta', () => {
        const a = lerAutorizacao(carimbarAutorizacao(undefined, ['horasExtras'], { id: 'u1', name: 'sbgneto' }))!;
        expect(nomeDoAutorizador(a, empregados, new Map([['u1', 'e1']]))).toBe('SILVIO');
    });

    it('sem vínculo nenhum, cai no nome da conta gravado', () => {
        const a = lerAutorizacao(carimbarAutorizacao(undefined, ['horasExtras'], { id: 'u9', name: 'sbgneto' }))!;
        expect(nomeDoAutorizador(a, empregados, new Map())).toBe('sbgneto');
    });
});

describe('alerta de conformidade (próximos 15 dias)', () => {
    // Data fixa, longe de hoje: o alerta recebe `hoje` por parâmetro.
    const HOJE = '2031-06-10';
    const d = (n: number) => diaMais(new Date(HOJE + 'T00:00:00'), n);
    const alertas = (employees: Employee[], daily: DailyAllocation[]) => alertasPreventivos({
        employees, dailyAllocations: daily, stopAllocations: [], shiftCycles: [ciclo], shifts: turnos,
        limiteHorasExtras: 40, horasReforcoAdm: 8,
    }, HOJE);
    const seguidos = (quem: string, de: number, qtd: number) =>
        Array.from({ length: qtd }, (_, i) => alocacao(quem, d(de + i)));

    it('só mostra quem já está escalado com 7 ou mais dias seguidos', () => {
        const oc = alertas([empregado('ANA'), empregado('BIA'), empregado('CAU')], [
            ...seguidos('ANA', 3, 7),   // 7: alerta
            ...seguidos('BIA', 3, 6),   // 6: não
            ...seguidos('CAU', 5, 9),   // 9: alerta
        ]);
        expect(oc.map(o => [o.employeeId, o.data, o.dataFim, o.dias])).toEqual([
            ['ANA', d(3), d(9), 7],
            ['CAU', d(5), d(13), 9],
        ]);
    });

    it('6 dias seguidos não alertam', () => {
        expect(alertas([empregado('ANA')], seguidos('ANA', 3, 6))).toEqual([]);
    });

    it('interstício < 11h na janela alerta, no dia do turno que chegou cedo', () => {
        const dobra = [alocacao('BIA', d(2)), alocacao('BIA', d(2), { shiftId: 'NOITE' })];
        const oc = alertas([empregado('BIA')], dobra);
        expect(oc.map(o => [o.tipo, o.employeeId, o.data, o.horasDescanso])).toEqual([['INTERSTICIO', 'BIA', d(2), 0]]);
        expect(descreverAlerta(oc[0]).detalhe).toMatch(/^0h de descanso/);
    });

    it('interstício antes de hoje ou depois da janela não alerta; o de hoje com a véspera, sim', () => {
        const dobra = (n: number) => [alocacao('BIA', d(n)), alocacao('BIA', d(n), { shiftId: 'NOITE' })];
        expect(alertas([empregado('BIA')], dobra(-2))).toEqual([]);
        expect(alertas([empregado('BIA')], dobra(DIAS_ALERTA_PREVENTIVO + 1))).toEqual([]);
        // noite de ontem (até 07:45 de hoje) emenda no dia de hoje às 07:45
        const virada = [alocacao('BIA', d(-1), { shiftId: 'NOITE' }), alocacao('BIA', d(0))];
        expect(alertas([empregado('BIA')], virada).map(o => [o.tipo, o.data])).toEqual([['INTERSTICIO', d(0)]]);
    });

    it('traz quem autorizou o interstício', () => {
        const dobra = [alocacao('BIA', d(2)), alocacao('BIA', d(2), {
            shiftId: 'NOITE', details: carimbarAutorizacao(undefined, ['intersticio'], { id: 'u1', name: 'MARIA' }),
        })];
        expect(alertas([empregado('BIA')], dobra)[0].autorizacao?.porNome).toBe('MARIA');
    });

    it('sequência em andamento conta; a que acabou antes de hoje ou começa depois da janela, não', () => {
        expect(alertas([empregado('ANA')], seguidos('ANA', -3, 7))).toHaveLength(1);                        // termina D3
        expect(alertas([empregado('ANA')], seguidos('ANA', -10, 7))).toEqual([]);                           // termina D-4
        expect(alertas([empregado('ANA')], seguidos('ANA', DIAS_ALERTA_PREVENTIVO + 1, 7))).toEqual([]);    // fora
        expect(alertas([empregado('ANA')], seguidos('ANA', DIAS_ALERTA_PREVENTIVO, 7))).toHaveLength(1);    // toca a borda
    });

    it('traz quem autorizou, e a descrição diz', () => {
        const daily = seguidos('ANA', 3, 7);
        daily[6] = { ...daily[6], details: carimbarAutorizacao(undefined, ['setimoDia'], { id: 'u1', name: 'MARIA' }) };
        const [oc] = alertas([empregado('ANA')], daily);
        expect(oc.autorizacao?.porNome).toBe('MARIA');
        expect(descreverAlerta(oc).autorizacao).toMatch(/^MARIA em /);
        expect(descreverAlerta(oc).detalhe).toBe('7 dias seguidos');
    });

    it('a busca cobre a margem dos dois lados e os meses inteiros que a janela toca', () => {
        const f = faixaDeAlerta(HOJE); // 10/06 → janela até 25/06
        expect(f).toMatchObject({ inicio: HOJE, fim: d(DIAS_ALERTA_PREVENTIVO) });
        expect(f.buscaInicio).toBe('2031-06-01');                   // o mês da HE começou antes da margem
        expect(f.buscaFim).toBe(d(DIAS_ALERTA_PREVENTIVO + MARGEM_DIAS_MES)); // 02/07: a margem passa do fim do mês

        const fimDoMes = faixaDeAlerta('2031-06-25'); // janela até 10/07
        expect(fimDoMes.buscaInicio).toBe('2031-06-01');
        expect(fimDoMes.buscaFim).toBe('2031-07-31');

        const inicioDoMes = faixaDeAlerta('2031-06-03');
        expect(inicioDoMes.buscaInicio).toBe(diaMais(new Date('2031-06-03T00:00:00'), -MARGEM_DIAS_MES));
    });

    describe('HE acima do limite', () => {
        const reforco = (data: string): EmployeeRecord => ({
            id: `r${data}`, sectorId: SETOR, type: 'REFORCO', value: 'REFORCO', startDate: data, endDate: data,
            details: JSON.stringify({ group: 'GX', duration: 12 }),
        });
        const estouro = (mes: string) => ['02', '09', '16', '23'].map(dd => reforco(`${mes}-${dd}`)); // 48h

        it('o mês atual entra, mesmo com o reforço antes de hoje', () => {
            const oc = alertas([empregado('ANA', estouro('2031-06')), empregado('BIA', [reforco('2031-06-02')])], []);
            expect(oc).toHaveLength(1);
            expect(oc[0]).toMatchObject({ tipo: 'HORAS_EXTRAS', employeeId: 'ANA', data: '2031-06-01', dataFim: '2031-06-30', horas: 48, limite: 40 });
            expect(descreverAlerta(oc[0])).toMatchObject({ periodo: 'Junho/2031', detalhe: '48h de 40h (excede 8h)' });
        });

        it('o mês passado não entra; o seguinte só quando a janela o alcança', () => {
            const ana = empregado('ANA', [...estouro('2031-05'), ...estouro('2031-07')]);
            expect(alertas([ana], [])).toEqual([]);
            const noFimDoMes = alertasPreventivos({
                employees: [ana], dailyAllocations: [], stopAllocations: [], shiftCycles: [ciclo], shifts: turnos,
                limiteHorasExtras: 40, horasReforcoAdm: 8,
            }, '2031-06-25');
            expect(noFimDoMes.map(o => [o.tipo, o.data])).toEqual([['HORAS_EXTRAS', '2031-07-01']]);
        });

        it('traz quem autorizou a HE', () => {
            const regs = estouro('2031-06');
            regs[3] = { ...regs[3], details: JSON.stringify(carimbarAutorizacao({ group: 'GX', duration: 12 }, ['horasExtras'], { id: 'u1', name: 'MARIA' })) };
            const [oc] = alertas([empregado('ANA', regs)], []);
            expect(oc.autorizacao?.porNome).toBe('MARIA');
        });
    });
});

describe('interstício < 11h na gravação', () => {
    const ctxDe = (employees: Employee[]) => ({
        employeesById: new Map(employees.map(e => [e.id, e])),
        stopAllocations: [],
        shiftCycles: [ciclo],
        shifts: turnos,
        hoje: toLocalISOString(hoje),
    });
    /** Primeiro dia, de hoje+10 em diante, em que o grupo G1 trabalha de DIA pela matriz. */
    const diaDoG1 = (() => {
        for (let n = 10; n < 20; n++) {
            const d = diaMais(hoje, n);
            if (calculateShiftGroup(new Date(d + 'T12:00:00'), 'DIA', false, [ciclo]) === 'G1') return d;
        }
        throw new Error('sem dia do G1');
    })();
    const doG1 = (id: string, registros: EmployeeRecord[] = []): Employee => ({
        ...empregado(id, registros),
        history: {
            absences: [], swaps: [], reinforcements: [],
            records: [{ id: `pht-${id}`, sectorId: SETOR, type: 'PHT', value: 'G1', startDate: '2000-01-01' }, ...registros],
        },
    });

    it('dobra dia → noite nova: 0h de descanso; conflito com reforço não é turno próprio', () => {
        const joao = empregado('JOAO');
        const dia = alocacao('JOAO', diaMais(hoje, 10)); // EXTRA no DIA
        const noite = alocacao('JOAO', diaMais(hoje, 10), { shiftId: 'NOITE' });
        const { violacoes } = encontrarAlocacoesQueGeramIntersticio([noite], [dia, noite], ctxDe([joao]));
        expect(violacoes).toHaveLength(1);
        expect(violacoes[0]).toMatchObject({ horasDescanso: 0, turnoProprio: false });
        expect(violacoes[0].conflito.data).toBe(diaMais(hoje, 10));
    });

    it('12h de descanso passa', () => {
        const joao = empregado('JOAO');
        const dia = alocacao('JOAO', diaMais(hoje, 10));
        const noiteSeguinte = alocacao('JOAO', diaMais(hoje, 11), { shiftId: 'NOITE' }); // 19:45 → 19:45 do dia seguinte
        const diaSeguinte = alocacao('JOAO', diaMais(hoje, 11)); // 19:45 → 07:45 = 12h
        expect(encontrarAlocacoesQueGeramIntersticio([diaSeguinte], [dia, diaSeguinte], ctxDe([joao])).violacoes).toEqual([]);
        expect(encontrarAlocacoesQueGeramIntersticio([noiteSeguinte], [dia, noiteSeguinte], ctxDe([joao])).violacoes).toEqual([]);
    });

    it('com o carimbo de interstício, passa', () => {
        const joao = empregado('JOAO');
        const dia = alocacao('JOAO', diaMais(hoje, 10));
        const noite = alocacao('JOAO', diaMais(hoje, 10), {
            shiftId: 'NOITE',
            details: carimbarAutorizacao(undefined, ['intersticio'], { id: 'u1', name: 'GERENTE' }),
        });
        expect(encontrarAlocacoesQueGeramIntersticio([noite], [dia, noite], ctxDe([joao])).violacoes).toEqual([]);
    });

    it('conflito com o turno do próprio grupo (escala do ciclo, sem alocação) é turno próprio', () => {
        const ana = doG1('ANA');
        const noite = alocacao('ANA', diaDoG1, { shiftId: 'NOITE' });
        const { violacoes } = encontrarAlocacoesQueGeramIntersticio([noite], [noite], ctxDe([ana]));
        expect(violacoes).toHaveLength(1);
        expect(violacoes[0]).toMatchObject({ turnoProprio: true, horasDescanso: 0 });
        expect(violacoes[0].conflito.data).toBe(diaDoG1);
        expect(violacoes[0].conflito.inicio.getHours()).toBe(7);
    });

    it('alocar no próprio turno não acrescenta trabalho e não gera', () => {
        const ana = doG1('ANA');
        const proprio = alocacao('ANA', diaDoG1, { status: 'NORMAL' });
        expect(encontrarAlocacoesQueGeramIntersticio([proprio], [proprio], ctxDe([ana])).violacoes).toEqual([]);
    });

    it('a sanitização descarta e devolve em bloqueadasIntersticio', () => {
        const joao = empregado('JOAO');
        const dia = alocacao('JOAO', diaMais(hoje, 10));
        const noite = alocacao('JOAO', diaMais(hoje, 10), { shiftId: 'NOITE' });
        const r = sanitizar([dia, noite], [dia], [joao]);
        expect(r.bloqueadasIntersticio.map(v => v.alocacao.id)).toEqual([noite.id]);
        expect(r.conflicts).toContain(noite.id);
        expect(r.sanitizedAllocations.map(a => a.id)).not.toContain(noite.id);
    });

    it('o relatório mostra quem autorizou o interstício', () => {
        const ANO = 2031;
        const ana = empregado('ANA');
        const daily = [
            alocacao('ANA', `${ANO}-03-05`),
            alocacao('ANA', `${ANO}-03-05`, {
                shiftId: 'NOITE',
                details: carimbarAutorizacao(undefined, ['intersticio'], { id: 'u1', name: 'MARIA' }),
            }),
        ];
        const oc = ocorrenciasIntersticio({
            employees: [ana], dailyAllocations: daily, stopAllocations: [], shiftCycles: [ciclo], shifts: turnos,
            inicio: `${ANO}-03-01`, fim: `${ANO}-03-31`, limiteHorasExtras: 40, horasReforcoAdm: 8,
        });
        expect(oc).toHaveLength(1);
        expect(oc[0].autorizacao?.porNome).toBe('MARIA');
    });
});

describe('mudança de registro que gera interstício ou 7º dia', () => {
    // Ciclo próprio: no dia 0 o G2 trabalha à noite; no dia 1 o G3 trabalha de dia.
    const ciclo3: ShiftCycle = {
        ...ciclo,
        id: 'ciclo-3',
        matrix: { 0: { DIA: 'G1', NOITE: 'G2' }, 1: { DIA: 'G3', NOITE: 'G1' } },
    };
    const turnos3 = ciclo3.shiftsConfig;
    const hojeStr = toLocalISOString(hoje);
    /** Dia (>= hoje+10) em que o G2 trabalha à noite — o seguinte é do G3 de dia. */
    const D = (() => {
        for (let n = 10; n < 14; n++) {
            const d = diaMais(hoje, n);
            if (calculateShiftGroup(new Date(d + 'T12:00:00'), 'NOITE', false, [ciclo3]) === 'G2') return d;
        }
        throw new Error('sem dia');
    })();
    const D1 = diaMais(new Date(D + 'T00:00:00'), 1);
    const pessoa = (id: string, grupo: string, registros: EmployeeRecord[] = []): Employee => ({
        ...empregado(id),
        history: {
            absences: [], swaps: [], reinforcements: [],
            records: [{ id: `pht-${id}`, sectorId: SETOR, type: 'PHT', value: grupo, startDate: '2000-01-01' }, ...registros],
        },
    });
    const phtt = (grupo: string, details?: string): EmployeeRecord =>
        ({ id: 'phtt-1', sectorId: SETOR, type: 'PHTT', value: grupo, startDate: D, endDate: D, details });
    const conferir = (antes: Employee, depois: Employee, daily: DailyAllocation[] = []) =>
        excecoesPorMudancaDeRegistros({
            antes, depois, dailyAllocations: daily, stopAllocations: [], shiftCycles: [ciclo3], shifts: turnos3, hoje: hojeStr, absenceTypes: [], adminStations: [],
        });

    it('o caso do OSCAR: PHTT para o G2 na véspera do turno do próprio G3 → interstício novo, turno próprio no dia seguinte', () => {
        const antes = pessoa('OSCAR', 'G3');
        const depois = pessoa('OSCAR', 'G3', [phtt('G2')]);
        const ex = conferir(antes, depois);
        const inter = ex.filter(x => x.tipo === 'INTERSTICIO');
        expect(inter).toHaveLength(1);
        expect(inter[0].ocorrencia.horasDescanso).toBe(0);
        expect(inter[0].turnoProprio?.data).toBe(D1);
        expect(inter[0].turnoProprio?.inicio.getHours()).toBe(7);
        expect(inter[0].datas.sort()).toEqual([D, D1]);
    });

    it('também com a alocação da noite já gravada (ela sozinha não acrescentava trabalho)', () => {
        const noite = alocacao('OSCAR', D, { shiftId: 'NOITE', status: 'NORMAL' });
        const ex = conferir(pessoa('OSCAR', 'G3'), pessoa('OSCAR', 'G3', [phtt('G2')]), [noite]);
        // Com a alocação já gravada, o interstício existe antes e depois — quem pergunta é a alocação.
        // O que importa aqui é não acusar em dobro.
        expect(ex.filter(x => x.tipo === 'INTERSTICIO').length).toBeLessThanOrEqual(1);
    });

    it('remover a ausência do turno do dia seguinte faz o interstício reaparecer', () => {
        const ausencia: EmployeeRecord = { id: 'aus-1', sectorId: SETOR, type: 'AUSENCIA', value: 'FALTA', startDate: D1, endDate: D1 };
        const antes = pessoa('OSCAR', 'G3', [phtt('G2'), ausencia]);
        const depois = pessoa('OSCAR', 'G3', [phtt('G2')]);
        const inter = conferir(antes, depois).filter(x => x.tipo === 'INTERSTICIO');
        expect(inter).toHaveLength(1);
        expect(inter[0].turnoProprio?.data).toBe(D1);
    });

    it('PHTT já carimbado para essas datas não gera nada novo', () => {
        const details = JSON.stringify(carimbarAutorizacao({}, ['intersticio'], { id: 'u1', name: 'GERENTE' }, new Date(), [D, D1]));
        expect(conferir(pessoa('OSCAR', 'G3'), pessoa('OSCAR', 'G3', [phtt('G2', details)]))).toEqual([]);
    });

    it('mudança sem efeito não gera nada', () => {
        expect(conferir(pessoa('OSCAR', 'G3'), pessoa('OSCAR', 'G3', [phtt('G3')]))).toEqual([]);
    });

    it('reforço que fecha sete dias gera 7º dia novo', () => {
        // Dia em que o G1 trabalha de dia (o dia D, índice 0 da matriz).
        const seis = Array.from({ length: 6 }, (_, i) => alocacao('ANA', diaMais(new Date(D + 'T00:00:00'), -6 + i)));
        const reforco: EmployeeRecord = {
            id: 'ref-1', sectorId: SETOR, type: 'REFORCO', value: 'REFORCO', startDate: D, endDate: D,
            details: JSON.stringify({ group: 'G1', shiftId: 'DIA' }),
        };
        const ex = conferir(pessoa('ANA', 'GX'), pessoa('ANA', 'GX', [reforco]), seis);
        const s7 = ex.filter(x => x.tipo === 'SETIMO_DIA');
        expect(s7).toHaveLength(1);
        expect(s7[0].ocorrencia.dias).toBe(7);
    });

    it('autorizacaoNaData lê o carimbo de um PHTT, só nas datas dele', () => {
        const details = JSON.stringify(carimbarAutorizacao({}, ['intersticio'], { id: 'u1', name: 'MARIA' }, new Date(), [D, D1]));
        const emp = pessoa('OSCAR', 'G3', [phtt('G2', details)]);
        expect(autorizacaoNaData({ date: D1, details: undefined }, emp, 'intersticio')?.porNome).toBe('MARIA');
        expect(autorizacaoNaData({ date: diaMais(new Date(D + 'T00:00:00'), 5), details: undefined }, emp, 'intersticio')).toBeUndefined();
    });

    describe('importação em massa', () => {
        const ctx = { dailyAllocations: [], stopAllocations: [], shiftCycles: [ciclo3], shifts: turnos3, hoje: hojeStr, absenceTypes: [], adminStations: [] };
        const ausenciaLonge: EmployeeRecord = {
            id: 'aus-longe', sectorId: SETOR, type: 'AUSENCIA', value: 'FALTA',
            startDate: diaMais(hoje, 30), endDate: diaMais(hoje, 30),
        };

        it('excecoesDaImportacao acusa só quem ganhou exceção', () => {
            const antes = [pessoa('OSCAR', 'G3'), pessoa('ANA', 'G1')];
            const depois = [pessoa('OSCAR', 'G3', [phtt('G2')]), pessoa('ANA', 'G1', [ausenciaLonge])];
            const r = excecoesDaImportacao(antes, depois, ctx);
            expect(r.map(x => x.depois.id)).toEqual(['OSCAR']);
            expect(r[0].excecoes.some(x => x.tipo === 'INTERSTICIO')).toBe(true);
        });

        it('quem não teve os registros mexidos nem é conferido', () => {
            const oscar = pessoa('OSCAR', 'G3', [phtt('G2')]);
            expect(excecoesDaImportacao([oscar], [oscar], ctx)).toEqual([]);
        });

        it('aceitarRegistrosSemExcecao recusa o PHTT e deixa entrar o evento inofensivo da mesma pessoa', () => {
            const r = aceitarRegistrosSemExcecao(pessoa('OSCAR', 'G3'), [phtt('G2'), ausenciaLonge], ctx);
            expect(r.recusados.map(x => x.id)).toEqual(['phtt-1']);
            expect(r.depois.history.records.map(x => x.id)).toEqual(['pht-OSCAR', 'aus-longe']);
        });

        it('autorizada, carimba os registros novos e a conferência não acusa mais nada', () => {
            const antes = pessoa('OSCAR', 'G3');
            const [x] = excecoesDaImportacao([antes], [pessoa('OSCAR', 'G3', [phtt('G2')])], ctx);
            const carimbado = carimbarRegistrosNovos(x, { id: 'u1', name: 'MARIA' });
            const novo = carimbado.history.records.find(r => r.id === 'phtt-1')!;
            expect(lerAutorizacao(novo.details)).toMatchObject({ intersticio: true, porNome: 'MARIA', datas: [D, D1] });
            // O PHT que já existia não é tocado.
            expect(carimbado.history.records[0]).toBe(x.depois.history.records[0]);
            expect(excecoesDaImportacao([antes], [carimbado], ctx)).toEqual([]);
        });
    });

    describe('PHTT que troca de grupo com a escala já montada (caso da KELI)', () => {
        // Ciclo de 3 dias: o G1 trabalha de dia no dia 0, de noite no dia 1 e folga no dia 2.
        const ciclo4: ShiftCycle = {
            ...ciclo,
            id: 'ciclo-4',
            cycleLength: 3,
            matrix: { 0: { DIA: 'G1', NOITE: 'G2' }, 1: { DIA: 'G2', NOITE: 'G1' }, 2: { DIA: 'G3', NOITE: 'G4' } },
        };
        const grupoNoTurno = (d: string, turno: string) => calculateShiftGroup(new Date(d + 'T12:00:00'), turno, false, [ciclo4]);
        /** Noite do G1 (>= hoje+10) cujo dia seguinte é dia útil (sem fim de semana nem feriado) — a folga do G1 vira dia de ADM. */
        const N = (() => {
            for (let n = 10; n < 30; n++) {
                const d = diaMais(hoje, n);
                const seguinte = new Date(d + 'T12:00:00');
                seguinte.setDate(seguinte.getDate() + 1);
                // Feriado também tira o dia do ADM: só o dia da semana não basta
                // (com hoje = 07/11/2026 o candidato caía na véspera do 20/11).
                const util = !isNonWorkingDay(seguinte);
                if (util && grupoNoTurno(d, 'NOITE') === 'G1') return d;
            }
            throw new Error('sem dia');
        })();
        const dia = (k: number) => diaMais(new Date(N + 'T00:00:00'), k);
        /** As alocações do G1 que a escala do mês já tinha, de N-1 a N+3. */
        const escalaDoG1 = (status: DailyAllocation['status']) => [-1, 0, 1, 2, 3].flatMap(k => {
            const d = dia(k);
            return ['DIA', 'NOITE'].filter(t => grupoNoTurno(d, t) === 'G1').map(t => alocacao('KELI', d, { shiftId: t, status }));
        });
        const phttAdm: EmployeeRecord = {
            id: 'phtt-keli', sectorId: SETOR, type: 'PHTT', value: 'ADM', startDate: dia(-1), endDate: dia(3),
            details: JSON.stringify({ admStationId: 'EXTRA' }),
        };
        const conferir4 = (daily: DailyAllocation[]) => excecoesPorMudancaDeRegistros({
            antes: pessoa('KELI', 'G1'), depois: pessoa('KELI', 'G1', [phttAdm]), dailyAllocations: daily, stopAllocations: [],
            shiftCycles: [ciclo4], shifts: ciclo4.shiftsConfig, hoje: hojeStr, absenceTypes: [], adminStations: [],
        });

        it('as alocações NORMAL do grupo antigo saem da conta, como a sanitização as apaga: nada a autorizar', () => {
            expect(conferir4(escalaDoG1('NORMAL'))).toEqual([]);
        });

        it('controle: reforço (EXTRA) no grupo antigo a sanitização mantém, e a noite antes do ADM é interstício', () => {
            const ex = conferir4(escalaDoG1('EXTRA'));
            expect(ex.some(x => x.tipo === 'INTERSTICIO')).toBe(true);
        });
    });

    it('rodízio de posto ADM (TROCA_ADM) não gera exceção: o horário do ADM não depende do posto', () => {
        // Se um dia o posto ADM passar a ter horário próprio, este teste cai e o
        // TrocaPostoAdmModal precisa da mesma conferência dos outros registros.
        const adm = (registros: EmployeeRecord[] = []) => pessoa('ADM1', 'ADM', registros);
        const troca: EmployeeRecord = {
            id: 'troca-1', sectorId: SETOR, type: 'TROCA_ADM', value: 'ADM',
            startDate: hojeStr, endDate: diaMais(hoje, 20), details: JSON.stringify({ admStationId: 'OUTRO POSTO' }),
        };
        const seis = Array.from({ length: 6 }, (_, i) => alocacao('ADM1', diaMais(hoje, 2 + i)));
        expect(conferir(adm(), adm([troca]), seis)).toEqual([]);
        expect(conferir(adm(), adm([{ ...troca, details: JSON.stringify({ admStationId: 'EXTRA' }) }]), seis)).toEqual([]);
    });
});

describe('HE gerada por PHTT em Banco de Horas', () => {
    const phtt = (id: string, inicio: string, horas: number, extra: Record<string, unknown> = {}): EmployeeRecord => ({
        id, sectorId: SETOR, type: 'PHTT', value: 'G1', startDate: inicio, endDate: inicio,
        details: JSON.stringify({ isBankHours: true, bankHoursValue: horas, ...extra }),
    });
    const entradaExcesso = (antes: Employee, recordsDepois: EmployeeRecord[], data: string) => excessoDeHorasExtras({
        antes, recordsDepois, data, dailyAllocations: [], stopAllocations: [], shiftCycles: [ciclo], shifts: turnos,
        limiteHorasExtras: 44, horasReforcoAdm: 8,
    });

    it('acusa o mês do início quando o PHTT passa do limite', () => {
        const fabio = empregado('FABIO');
        const depois = [...fabio.history.records, phtt('p1', '2031-10-05', 88)];
        expect(entradaExcesso(fabio, depois, '2031-10-05')).toEqual({ mes: '2031-10-01', antes: 0, depois: 88, limite: 44 });
    });

    it('no limite, ou sem aumentar a HE (edição que não mexe nas horas), não acusa', () => {
        const fabio = empregado('FABIO');
        expect(entradaExcesso(fabio, [...fabio.history.records, phtt('p1', '2031-10-05', 44)], '2031-10-05')).toBeNull();
        const comPhtt = empregado('FABIO', [phtt('p1', '2031-10-05', 88)]);
        const editado = comPhtt.history.records.map(r => r.id === 'p1' ? { ...r, endDate: '2031-10-06' } : r);
        expect(entradaExcesso(comPhtt, editado, '2031-10-05')).toBeNull();
    });

    it('a tela anual reconhece a autorização gravada no PHTT', () => {
        const aut = carimbarAutorizacao({}, ['horasExtras'], { id: 'u1', name: 'MARIA' });
        const fabio = empregado('FABIO', [phtt('p1', '2031-10-05', 88, aut)]);
        const { inicio, fim } = intervaloDoAno(2031);
        const [oc] = ocorrenciasHorasExtras({
            employees: [fabio], dailyAllocations: [], stopAllocations: [], shiftCycles: [ciclo], shifts: turnos,
            inicio, fim, limiteHorasExtras: 44, horasReforcoAdm: 8,
        });
        expect(oc).toMatchObject({ horas: 88, data: '2031-10-01' });
        expect(oc.autorizacao?.porNome).toBe('MARIA');
    });

    it('editar sem nova pergunta mantém o carimbo de HE do original', () => {
        const original = JSON.stringify(carimbarAutorizacao({ isBankHours: true }, ['horasExtras'], { id: 'u1', name: 'MARIA' }));
        const novo = JSON.stringify({ isBankHours: true, bankHoursValue: 88 });
        const mantido = JSON.parse(manterAutorizacaoDeHorasExtras(novo, original)!);
        expect(mantido.bankHoursValue).toBe(88);
        expect(lerAutorizacao(mantido)?.porNome).toBe('MARIA');
        // original sem HE autorizada: nada muda
        expect(manterAutorizacaoDeHorasExtras(novo, JSON.stringify({ isBankHours: true }))).toBe(novo);
    });

    // REFORCO editado: a HE do mês muda pelo registro (horas, ou permuta virando
    // remunerado), e a edição passa pela mesma conta.
    const reforcoHE = (id: string, data: string, horas: number, valor: 'REFORCO' | 'PERMUTA' = 'REFORCO'): EmployeeRecord => ({
        id, sectorId: SETOR, type: 'REFORCO', startDate: data, endDate: data, value: valor,
        details: JSON.stringify({ duration: horas, shiftId: 'DIA', group: 'G1' }),
    });

    it('reforço editado com mais horas, passando do limite, acusa', () => {
        const ana = empregado('ANA', [reforcoHE('r1', '2031-10-03', 12), reforcoHE('r2', '2031-10-10', 12), reforcoHE('r3', '2031-10-17', 12), reforcoHE('r4', '2031-10-24', 6)]);
        const editado = ana.history.records.map(r => r.id === 'r4' ? reforcoHE('r4', '2031-10-24', 12) : r);
        expect(entradaExcesso(ana, editado, '2031-10-24')).toEqual({ mes: '2031-10-01', antes: 42, depois: 48, limite: 44 });
        // reduzir as horas não pergunta
        const reduzido = ana.history.records.map(r => r.id === 'r1' ? reforcoHE('r1', '2031-10-03', 6) : r);
        expect(entradaExcesso(ana, reduzido, '2031-10-03')).toBeNull();
    });

    it('permuta virando reforço remunerado passa a contar HE', () => {
        const ana = empregado('ANA', [reforcoHE('r1', '2031-10-03', 12), reforcoHE('r2', '2031-10-10', 12), reforcoHE('r3', '2031-10-17', 12), reforcoHE('p1', '2031-10-24', 12, 'PERMUTA')]);
        const convertido = ana.history.records.map(r => r.id === 'p1' ? reforcoHE('p1', '2031-10-24', 12) : r);
        expect(entradaExcesso(ana, convertido, '2031-10-24')).toEqual({ mes: '2031-10-01', antes: 36, depois: 48, limite: 44 });
    });
});

describe('origemDaOcorrencia: o alerta leva a quem gerou a não conformidade', () => {
    const entrada = (employees: Employee[], dailyAllocations: DailyAllocation[] = []) => ({
        employees, dailyAllocations, stopAllocations: [], shiftCycles: [ciclo], shifts: turnos,
        horasReforcoAdm: 8, limiteHorasExtras: 44,
    });
    const reforco = (id: string, data: string, horas: number, valor: 'REFORCO' | 'PERMUTA' = 'REFORCO', createdAt?: string): EmployeeRecord => ({
        id, sectorId: SETOR, type: 'REFORCO', startDate: data, endDate: data, value: valor, createdAt,
        details: JSON.stringify({ duration: horas, shiftId: 'DIA', group: 'G1' }),
    });
    const heDe = (emp: Employee, aloc: DailyAllocation[] = []) => {
        const { inicio, fim } = intervaloDoAno(2031);
        const [o] = ocorrenciasHorasExtras({ ...entrada([emp], aloc), inicio, fim });
        return o;
    };

    it('HE: o reforço que fez o mês passar do limite, não o primeiro nem o último', () => {
        const ana = empregado('ANA', [
            reforco('r1', '2031-10-03', 12), reforco('r2', '2031-10-10', 12), reforco('r3', '2031-10-17', 12),
            reforco('r4', '2031-10-24', 12), reforco('r5', '2031-10-28', 12),
        ]);
        expect(origemDaOcorrencia(heDe(ana), entrada([ana]))).toEqual({ tipo: 'REGISTRO', recordId: 'r4', data: '2031-10-24' });
    });

    it('HE: permuta não conta; PHTT em Banco de Horas conta', () => {
        const phttBanco: EmployeeRecord = {
            id: 'p1', sectorId: SETOR, type: 'PHTT', value: 'G1', startDate: '2031-10-20', endDate: '2031-10-21',
            details: JSON.stringify({ isBankHours: true, bankHoursValue: 24 }),
        };
        const ana = empregado('ANA', [reforco('r1', '2031-10-03', 12), reforco('x', '2031-10-05', 12, 'PERMUTA'), reforco('r2', '2031-10-10', 12), phttBanco]);
        expect(origemDaOcorrencia(heDe(ana), entrada([ana]))).toEqual({ tipo: 'REGISTRO', recordId: 'p1', data: '2031-10-20' });
    });

    it('HE: alocação com hora extra e sem registro leva à alocação', () => {
        const ana = empregado('ANA');
        const comHE = alocacao('ANA', '2031-10-15', { status: 'NORMAL', details: { overtimeHours: 50 } as any });
        expect(origemDaOcorrencia(heDe(ana, [comHE]), entrada([ana], [comHE]))).toEqual({ tipo: 'ALOCACAO', alocacao: comHE });
    });

    it('7º dia: a alocação extra mais recente — ou o reforço por trás dela', () => {
        const joao = empregado('JOAO');
        const dias = Array.from({ length: 7 }, (_, i) => alocacao('JOAO', diaMais(hoje, 2 + i)));
        const { inicio, fim } = { inicio: diaMais(hoje, 0), fim: diaMais(hoje, 15) };
        const [o] = ocorrenciasSetimoDia({ ...entrada([joao], dias), inicio, fim });
        expect(origemDaOcorrencia(o, entrada([joao], dias))).toEqual({ tipo: 'ALOCACAO', alocacao: dias[6] });

        const comReforco = empregado('JOAO', [reforco('rf', dias[6].date, 12)]);
        expect(origemDaOcorrencia(o, entrada([comReforco], dias))).toEqual({ tipo: 'REGISTRO', recordId: 'rf', data: dias[6].date });
    });
});
