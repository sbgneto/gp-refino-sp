import { describe, it, expect } from 'vitest';
import { Employee, ShiftCycle } from '../types';
import { getShiftCycleAt } from './shiftConfigUtils';
import { getAdmStationIdOnDate, getOriginalGroupOnDate, hasAbsenceRecordOnDate } from './scheduleUtils';
import { isNonWorkingDay } from './dateUtils';
import {
    CycleRow, dobrarLinha, ehDiaNaoUtil, escaparTexto, eventosAdm, eventosDaEscala, formatarUtc, getCycleAt,
    grupoNaData, montarCalendario, OpcoesAdm, postoAdmNaData, RecordRow, temAusenciaNaData,
} from '../supabase/functions/escala-ics/ics';

/**
 * O calendário .ics é gerado na Edge Function `escala-ics`, longe da tela. Um
 * horário errado ali não dá erro: a pessoa chega uma hora atrasada ao turno
 * porque o celular disse. Por isso o que decide o horário fica fixado aqui —
 * inclusive a vigência do ciclo, comparada com a função do app em vez de
 * repetida à mão (a Edge Function tem uma cópia; ver replicas.md).
 */

const turnos = [
    { id: 'DIA', name: 'DIA', startTime: '07:45', duration: 12 },
    { id: 'NOITE', name: 'NOITE', startTime: '19:45', duration: 12 },
];

const ciclo = (from: string | null, until: string | null, cfg = turnos): CycleRow =>
    ({ shifts_config: cfg, effective_from: from, effective_until: until });

const comoApp = (c: CycleRow, i: number): ShiftCycle => ({
    id: `c${i}`, sectorId: 's', baseDate: '2020-01-01', cycleLength: 1, matrix: {}, reinforcementMatrix: {},
    hasReinforcement: false, groups: [], shiftsConfig: [],
    effectiveFrom: c.effective_from as string, effectiveUntil: c.effective_until ?? undefined,
});

describe('getCycleAt (réplica de getShiftCycleAt)', () => {
    const ciclos = [
        ciclo('2025-01-01', '2026-03-31'),
        ciclo('2026-04-01', null),
        ciclo('2026-03-31', '2026-03-31'), // sobreposição de um dia
        ciclo(null, '2024-12-31'),
    ];
    const datas = ['2024-06-01', '2025-01-01', '2026-03-30', '2026-03-31', '2026-04-01', '2027-01-01'];

    it.each(datas)('escolhe a mesma versão que o app em %s', data => {
        const doApp = getShiftCycleAt(ciclos.map(comoApp), data);
        const daFuncao = getCycleAt(ciclos, data);
        expect(daFuncao ? ciclos.indexOf(daFuncao) : -1)
            .toBe(doApp ? ciclos.map(comoApp).findIndex(c => c.id === doApp.id) : -1);
    });
});

describe('eventosDaEscala', () => {
    const agora = new Date('2026-09-27T12:00:00Z');

    it('turno do dia 07:45 local vira 10:45Z e dura o que o ciclo diz', () => {
        const ev = eventosDaEscala(
            [{ id: 'a1', date: '2026-10-07', shift_name: 'DIA', status: 'NORMAL', station_name: 'Painel' }],
            [ciclo('2020-01-01', null)], agora,
        );
        expect(ev).toContain('DTSTART:20261007T104500Z');
        expect(ev).toContain('DTEND:20261007T224500Z');
        expect(ev).toContain('SUMMARY:Turno DIA — Painel');
        expect(ev).toContain('UID:a1@gp-refino');
    });

    it('turno da noite atravessa a meia-noite no dia seguinte', () => {
        const ev = eventosDaEscala(
            [{ id: 'a2', date: '2026-10-07', shift_name: 'NOITE', status: 'EXTRA', station_name: null }],
            [ciclo('2020-01-01', null)], agora,
        );
        expect(ev).toContain('DTSTART:20261007T224500Z');
        expect(ev).toContain('DTEND:20261008T104500Z');
        expect(ev).toContain('SUMMARY:Turno NOITE (reforço)');
    });

    it('usa o horário da versão do ciclo vigente NA DATA do turno', () => {
        const ciclos = [
            ciclo('2020-01-01', '2026-09-30'),
            ciclo('2026-10-01', null, [{ id: 'DIA', name: 'DIA', startTime: '07:00', duration: 8 }]),
        ];
        const antes = eventosDaEscala([{ id: 'x', date: '2026-09-30', shift_name: 'DIA', status: 'NORMAL', station_name: null }], ciclos, agora);
        const depois = eventosDaEscala([{ id: 'y', date: '2026-10-01', shift_name: 'DIA', status: 'NORMAL', station_name: null }], ciclos, agora);
        expect(antes).toContain('DTSTART:20260930T104500Z');
        expect(depois).toContain('DTSTART:20261001T100000Z');
        expect(depois).toContain('DTEND:20261001T180000Z');
    });

    it('acha o turno pelo nome quando a alocação guarda o nome e não o id', () => {
        const ev = eventosDaEscala(
            [{ id: 'n', date: '2026-10-07', shift_name: 'Noturno', status: 'NORMAL', station_name: null }],
            [ciclo('2020-01-01', null, [{ id: 'T2', name: 'Noturno', startTime: '19:00', duration: 12 }])], agora,
        );
        expect(ev).toContain('DTSTART:20261007T220000Z');
        expect(ev).toContain('SUMMARY:Turno Noturno');
    });

    it('pula alocação cujo turno não existe no ciclo (sem início, sem evento)', () => {
        expect(eventosDaEscala(
            [{ id: 'z', date: '2026-10-07', shift_name: 'MISTERIO', status: 'NORMAL', station_name: null }],
            [ciclo('2020-01-01', null)], agora,
        )).toEqual([]);
    });
});

describe('formato RFC 5545', () => {
    it('escapa vírgula, ponto e vírgula, barra e quebra de linha', () => {
        expect(escaparTexto('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    });

    it('dobra em 75 octetos sem partir caractere acentuado', () => {
        const longa = 'SUMMARY:' + 'ção'.repeat(40);
        const dobrada = dobrarLinha(longa);
        const enc = new TextEncoder();
        for (const parte of dobrada.split('\r\n')) expect(enc.encode(parte).length).toBeLessThanOrEqual(75);
        expect(dobrada.split('\r\n').map((p, i) => (i === 0 ? p : p.slice(1))).join('')).toBe(longa);
    });

    it('calendário usa CRLF e fecha o VCALENDAR', () => {
        const cal = montarCalendario('Escala — ANA', []);
        expect(cal.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
        expect(cal.endsWith('END:VCALENDAR\r\n')).toBe(true);
        expect(cal).not.toMatch(/[^\r]\n/);
    });

    it('formatarUtc', () => {
        expect(formatarUtc(new Date('2026-10-07T10:45:00.123Z'))).toBe('20261007T104500Z');
    });
});

// ─── ADM ─────────────────────────────────────────────────────────────────
// O ADM não tem alocação: sai dos registros. Cada regra copiada do app é
// comparada com a função original, em vez de repetida à mão (par 11 em
// replicas.md).

const reg = (type: string, value: string | null, start: string, end: string | null = null, details: Record<string, unknown> | null = null): RecordRow =>
    ({ type, value, start_date: start, end_date: end, details: details ? JSON.stringify(details) : null });

const comoEmpregado = (regs: RecordRow[]): Employee => ({
    id: 'e', status: 'ACTIVE', sectorId: 's',
    history: {
        absences: [],
        // `id` e `created_at` repassados quando a linha os tem: são o desempate
        // da precedência entre PHTT sobrepostos, e o teste precisa que os dois
        // lados desempatem pelo MESMO dado.
        records: regs.map((r, i) => ({
            id: r.id ?? `r${i}`, type: r.type, value: r.value ?? '', startDate: r.start_date,
            endDate: r.end_date ?? undefined, details: r.details as string | undefined,
            createdAt: r.created_at ?? undefined,
        })),
    },
} as unknown as Employee);

const localDate = (d: string) => new Date(`${d}T00:00:00`);

describe('grupoNaData (réplica de getOriginalGroupOnDate)', () => {
    const regs = [
        reg('PHT', 'G3', '2020-01-01'),
        reg('PHT', 'G1', '2025-06-01'),
        reg('PHTT', 'ADM', '2026-08-27', '2027-02-28', { admStationId: 'OPMAN U-01' }),
        reg('PHTT', '12', '2026-01-10', '2026-01-10'), // banco de horas: numérico, ignorado
    ];
    const datas = ['2019-12-31', '2020-01-01', '2025-05-31', '2025-06-01', '2026-01-10', '2026-08-26', '2026-08-27', '2027-02-28', '2027-03-01'];
    it.each(datas)('dá o mesmo grupo que o app em %s', d => {
        expect(grupoNaData(regs, d)).toBe(getOriginalGroupOnDate(comoEmpregado(regs), localDate(d)));
    });
});

describe('grupoNaData com PHTT sobreposto: precedência, não ordem do array', () => {
    // Um PHTT ADM de meses com um G4 de dois dias dentro; e dois PHTT com o mesmo
    // intervalo, desempatados pelo `created_at`. Nas duas ordens do array.
    const base = [
        reg('PHT', 'G1', '2020-01-01'),
        reg('PHTT', 'ADM', '2026-08-01', '2026-12-31', { admStationId: 'GPI' }),
        reg('PHTT', 'G4', '2026-10-05', '2026-10-06'),
        { ...reg('PHTT', 'G2', '2026-11-10', '2026-11-11'), id: 'a', created_at: '2026-11-01T10:00:00+00:00' },
        { ...reg('PHTT', 'G3', '2026-11-10', '2026-11-11'), id: 'b', created_at: '2026-11-02T10:00:00+00:00' },
        { ...reg('PHTT', 'G5', '2026-12-20', '2026-12-31'), id: 'c', created_at: '2026-12-01T10:00:00+00:00' },
        { ...reg('PHTT', 'G2', '2026-12-20', '2026-12-21'), id: 'd', created_at: '2026-11-01T10:00:00+00:00' },
    ];
    const datas = ['2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07', '2026-11-10', '2026-12-20', '2026-12-22'];
    for (const [nome, regs] of [['ordem original', base], ['ordem inversa', [...base].reverse()]] as const) {
        it.each(datas)(`${nome}: mesmo grupo que o app em %s`, d => {
            expect(grupoNaData([...regs], d)).toBe(getOriginalGroupOnDate(comoEmpregado([...regs]), localDate(d)));
            expect(postoAdmNaData([...regs], d)).toBe(getAdmStationIdOnDate(comoEmpregado([...regs]).history.records, d) ?? '');
        });
    }
    it('os casos fixados', () => {
        expect(grupoNaData(base, '2026-10-05')).toBe('G4');   // o curto dentro do longo
        expect(grupoNaData(base, '2026-10-07')).toBe('ADM');
        expect(grupoNaData(base, '2026-11-10')).toBe('G3');   // mesmo intervalo: o lançado por último
        expect(grupoNaData(base, '2026-12-20')).toBe('G2');   // mesmo início: o de fim mais próximo
        expect(grupoNaData(base, '2026-12-22')).toBe('G5');
    });
});

describe('postoAdmNaData (réplica de getAdmStationIdOnDate)', () => {
    const regs = [
        reg('PHT', 'ADM', '2020-01-01', null, { admStationId: 'GPI' }),
        reg('PHTT', 'G2', '2026-03-01', '2026-03-31'),
        reg('PHTT', 'ADM', '2026-08-27', '2027-02-28', { admStationId: 'OPMAN U-01' }),
        reg('TROCA_ADM', 'ADM', '2026-09-10', '2026-09-20', { admStationId: 'SALA DE CONTROLE' }),
        reg('PHTT', '12', '2026-09-15', '2026-09-15'), // banco de horas: numérico, ignorado
    ];
    const datas = ['2025-01-01', '2026-03-15', '2026-08-27', '2026-09-09', '2026-09-10', '2026-09-15', '2026-09-20', '2026-09-21', '2027-03-01'];
    it.each(datas)('dá o mesmo posto que o app em %s', d => {
        const app = getAdmStationIdOnDate(comoEmpregado(regs).history.records, d) ?? '';
        const naData = grupoNaData(regs, d) === 'ADM' ? postoAdmNaData(regs, d) : '';
        expect(naData).toBe(app);
    });
    it('o rodízio vence o PHTT enquanto vigente', () => {
        expect(postoAdmNaData(regs, '2026-09-15')).toBe('SALA DE CONTROLE');
        expect(postoAdmNaData(regs, '2026-09-21')).toBe('OPMAN U-01');
    });
});

describe('ehDiaNaoUtil (réplica de isNonWorkingDay)', () => {
    const extras = [{ day: 8, month: 12, name: 'Padroeira' }];
    // Dois anos inteiros: pega fim de semana, fixos, móveis (Carnaval, Sexta
    // Santa, Corpus Christi) e o feriado extra do setor.
    const datas: string[] = [];
    for (let t = Date.UTC(2026, 0, 1); t <= Date.UTC(2027, 11, 31); t += 86400_000) {
        datas.push(new Date(t).toISOString().slice(0, 10));
    }
    it('concorda com o app em todos os dias de 2026 e 2027', () => {
        const divergentes = datas.filter(d => ehDiaNaoUtil(d, extras) !== isNonWorkingDay(localDate(d), extras));
        expect(divergentes).toEqual([]);
    });
});

describe('temAusenciaNaData (réplica de hasAbsenceRecordOnDate, caso ADM)', () => {
    const regs = [
        reg('AUSENCIA', 'FÉRIAS', '2026-10-19', '2026-10-22'),
        reg('FALTA', 'x', '2026-11-03', '2026-11-03'), // formato legado
        reg('AUSENCIA', 'DÉBITO DE HORAS', '2026-11-04', '2026-11-04', { duration: 4 }),
        reg('AUSENCIA', 'DÉBITO DE HORAS', '2026-11-05', '2026-11-05', { duration: 7 }),
        reg('AUSENCIA', 'FOLGA POR PERMUTA', '2026-11-06', '2026-11-06'),
        reg('TIPO DO SETOR', 'x', '2026-11-09', '2026-11-09'),
        reg('PHTT', 'ADM', '2026-08-27', '2027-02-28'),
    ];
    const tipos = ['TIPO DO SETOR'];
    const datas = ['2026-10-18', '2026-10-19', '2026-10-22', '2026-10-23', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09'];
    it.each(datas)('dá a mesma resposta que o app em %s', d => {
        const doApp = hasAbsenceRecordOnDate(
            comoEmpregado(regs), localDate(d), [], [], tipos.map(name => ({ name }) as never),
        );
        expect(temAusenciaNaData(regs, d, tipos)).toBe(doApp);
    });
});

describe('eventosAdm', () => {
    const agora = new Date('2026-09-30T12:00:00Z');
    const base = (extra: Partial<OpcoesAdm> = {}): OpcoesAdm => ({
        employeeId: 'emp1',
        registros: [
            reg('PHT', 'G3', '2020-01-01'),
            reg('PHTT', 'ADM', '2026-09-28', '2026-10-16', { admStationId: 'OPMAN U-01' }),
            reg('TROCA_ADM', null, '2026-10-01', '2026-10-02', { admStationId: 'GPI' }),
            reg('AUSENCIA', 'FÉRIAS', '2026-10-05', '2026-10-06'),
        ],
        de: '2026-09-26', ate: '2026-10-16',
        diasComTurno: new Set(),
        inicio: '07:45:00', horasTrabalhadas: 8,
        agora,
        ...extra,
    });
    const inicios = (ev: string[]) => ev.filter(l => l.startsWith('DTSTART:')).map(l => l.slice(8, 16));

    it('dia útil de ADM vira 07:45–16:45 local (8h + 1h de almoço)', () => {
        const ev = eventosAdm(base());
        expect(ev).toContain('DTSTART:20260928T104500Z');
        expect(ev).toContain('DTEND:20260928T194500Z');
        expect(ev).toContain('UID:adm-emp1-2026-09-28@gp-refino');
        expect(ev).toContain('SUMMARY:ADM — OPMAN U-01');
    });

    it('antes do PHTT (grupo de turno), fim de semana, feriado e ausência ficam de fora', () => {
        // 26–27/09 é antes do PHTT e fim de semana; 03–04/10 fim de semana;
        // 05–06/10 férias; 12/10 feriado.
        expect(inicios(eventosAdm(base()))).toEqual([
            '20260928', '20260929', '20260930', '20261001', '20261002',
            '20261007', '20261008', '20261009', '20261013', '20261014', '20261015', '20261016',
        ]);
    });

    it('rodízio (TROCA_ADM) vence o posto do PHTT', () => {
        const ev = eventosAdm(base({ de: '2026-10-01', ate: '2026-10-01' }));
        expect(ev).toContain('SUMMARY:ADM — GPI');
    });

    it('dia com turno alocado não ganha ADM junto', () => {
        expect(inicios(eventosAdm(base({ de: '2026-09-28', ate: '2026-09-29', diasComTurno: new Set(['2026-09-28']) }))))
            .toEqual(['20260929']);
    });

    it('fim de semana com REFORCO lançado conta', () => {
        const b = base({ de: '2026-10-03', ate: '2026-10-04' });
        b.registros.push(reg('REFORCO', 'REFORCO', '2026-10-03', '2026-10-03', { group: 'ADM' }));
        expect(inicios(eventosAdm(b))).toEqual(['20261003']);
    });

    it('sem horário configurado usa 07:45, como o relatório mensal', () => {
        expect(eventosAdm(base({ de: '2026-09-28', ate: '2026-09-28', inicio: null, horasTrabalhadas: null })))
            .toContain('DTEND:20260928T194500Z');
    });
});
