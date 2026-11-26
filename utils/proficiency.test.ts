import { describe, it, expect } from 'vitest';
import { Employee, EmployeeRecord, ProficiencyAssessment, ProficiencyLevel } from '../types';
import {
    AVALIADOR_MIGRACAO, atLeast, canInstructAt, getProficiencyLevel, getReviewInfo,
    isExperienced, planejarAvaliacao, suggestLevelUpgrade,
    reconciliarConhecimento, mesesDesde, horasNoPosto,
    niveisPermitidos, getEndedKnowledgeRecord, categoriaDaCelula, comPromocaoAutomatica,
} from './proficiency';
import { isStationExclusivelyInexperienced } from './scheduleUtils';
import { WorkStationWithConfig } from '../types';
import { getSectorSystemIds, isSystemEmployee } from '../data';

let seq = 0;
const avaliacao = (posto: string, level: ProficiencyLevel, desde: string, extra: Partial<ProficiencyAssessment> = {}): ProficiencyAssessment => ({
    id: `a${++seq}`, employeeId: 'E', sectorId: 'x', stationName: posto, level, effectiveDate: desde,
    createdAt: `${desde}T10:00:00Z`, assessedByName: 'Gerente', ...extra,
});
const conhece = (posto: string, desde: string, ate?: string): EmployeeRecord =>
    ({ id: `k-${posto}-${desde}`, type: 'CONHECIMENTO', value: posto, startDate: desde, endDate: ate } as EmployeeRecord);

const emp = (records: EmployeeRecord[], proficiency?: ProficiencyAssessment[], instructor = false): Employee => ({
    id: 'E', sectorId: 'x', name: 'E', shortName: 'E', key: 'E', matricula: 'E', status: 'ACTIVE',
    history: { absences: [], swaps: [], reinforcements: [], records },
    proficiency,
    instructor: instructor ? {} : null,
});

describe('getProficiencyLevel', () => {
    it('CONHECIMENTO sem avaliação é VO', () => {
        expect(getProficiencyLevel(emp([conhece('P1', '2020-01-01')], []), 'P1', '2026-01-01')).toBe('VO');
    });

    it('sem CONHECIMENTO e sem avaliação não há nível', () => {
        expect(getProficiencyLevel(emp([], []), 'P1', '2026-01-01')).toBeNull();
    });

    it('vale a avaliação vigente na data — a futura ainda não', () => {
        const e = emp([conhece('P1', '2020-01-01')], [avaliacao('P1', 'VO', '2020-01-01'), avaliacao('P1', 'VS', '2024-01-01')]);
        expect(getProficiencyLevel(e, 'P1', '2023-12-31')).toBe('VO');
        expect(getProficiencyLevel(e, 'P1', '2024-01-01')).toBe('VS');
    });

    it('na mesma data, vale a gravada por último', () => {
        const e = emp([conhece('P1', '2020-01-01')], [
            avaliacao('P1', 'VP', '2024-01-01', { createdAt: '2024-01-01T08:00:00Z' }),
            avaliacao('P1', 'VS', '2024-01-01', { createdAt: '2024-01-01T09:00:00Z' }),
        ]);
        expect(getProficiencyLevel(e, 'P1', '2025-01-01')).toBe('VS');
    });

    it('no empate exato de data e gravação, vale o nível mais alto — independe da ordem lida', () => {
        const mesmo = { createdAt: '2024-01-01T08:00:00Z' };
        const vo = avaliacao('P1', 'VO', '2024-01-01', mesmo);
        const vs = avaliacao('P1', 'VS', '2024-01-01', mesmo);
        expect(getProficiencyLevel(emp([conhece('P1', '2024-01-01')], [vo, vs]), 'P1', '2025-01-01')).toBe('VS');
        expect(getProficiencyLevel(emp([conhece('P1', '2024-01-01')], [vs, vo]), 'P1', '2025-01-01')).toBe('VS');
    });

    it('VB/VE valem sem CONHECIMENTO (em formação)', () => {
        expect(getProficiencyLevel(emp([], [avaliacao('P1', 'VE', '2025-01-01')]), 'P1', '2026-01-01')).toBe('VE');
    });

    it('nível operacional não sobrevive ao CONHECIMENTO encerrado', () => {
        const e = emp([conhece('P1', '2020-01-01', '2025-06-30')], [avaliacao('P1', 'VS', '2022-01-01')]);
        expect(getProficiencyLevel(e, 'P1', '2025-06-30')).toBe('VS');
        expect(getProficiencyLevel(e, 'P1', '2025-07-01')).toBeNull();
    });
});

describe('isExperienced', () => {
    it('com avaliações carregadas, experiente é VS ou VP — anos não contam', () => {
        const antigo = conhece('P1', '2010-01-01');
        expect(isExperienced(emp([antigo], []), 'P1', 3, '2026-01-01')).toBe(false);
        expect(isExperienced(emp([antigo], [avaliacao('P1', 'VS', '2010-01-01')]), 'P1', 3, '2026-01-01')).toBe(true);
        expect(isExperienced(emp([antigo], [avaliacao('P1', 'VP', '2010-01-01')]), 'P1', 3, '2026-01-01')).toBe(true);
    });

    it('sem avaliações carregadas cai na regra antiga, por anos', () => {
        // Antes da migração ninguém teria VS; sem este recuo todo posto de
        // duas vagas acenderia o alerta.
        expect(isExperienced(emp([conhece('P1', '2020-01-01')]), 'P1', 3, '2026-01-01')).toBe(true);
        expect(isExperienced(emp([conhece('P1', '2025-01-01')]), 'P1', 3, '2026-01-01')).toBe(false);
    });
});

describe('alerta de posto sem referência', () => {
    const posto = { id: 'P1', name: 'P1', minOperators: 2, requiredExperienceYears: 3 } as WorkStationWithConfig;
    const pessoa = (level: ProficiencyLevel) => emp([conhece('P1', '2025-01-01')], [avaliacao('P1', level, '2025-01-01')]);

    it('equipe só de VO dispara', () => {
        expect(isStationExclusivelyInexperienced([pessoa('VO'), pessoa('VO')], posto, '2026-01-01', 2)).toBe(true);
    });

    it('um VS na equipe resolve', () => {
        expect(isStationExclusivelyInexperienced([pessoa('VO'), pessoa('VS')], posto, '2026-01-01', 2)).toBe(false);
    });
});

describe('suggestLevelUpgrade', () => {
    it('sugere VS a quem está em VO há os anos do posto', () => {
        const e = emp([conhece('P1', '2020-01-01')], [avaliacao('P1', 'VO', '2022-01-01')]);
        expect(suggestLevelUpgrade(e, 'P1', 3, '2024-12-31')).toBeNull();
        expect(suggestLevelUpgrade(e, 'P1', 3, '2025-01-02')).toBe('VS');
    });

    it('sem avaliação, conta desde o início do CONHECIMENTO; 0 conta como 3', () => {
        const e = emp([conhece('P1', '2020-01-01')], []);
        expect(suggestLevelUpgrade(e, 'P1', 0, '2023-01-02')).toBe('VS');
    });

    it('não sugere a quem já é VS', () => {
        const e = emp([conhece('P1', '2010-01-01')], [avaliacao('P1', 'VS', '2012-01-01')]);
        expect(suggestLevelUpgrade(e, 'P1', 3, '2026-01-01')).toBeNull();
    });
});

describe('canInstructAt', () => {
    const base = [conhece('P1', '2010-01-01'), conhece('P2', '2025-01-01')];
    const avals = [avaliacao('P1', 'VS', '2012-01-01'), avaliacao('P2', 'VO', '2025-01-01')];

    it('instrutor só instrui onde é VS/VP', () => {
        const e = emp(base, avals, true);
        expect(canInstructAt(e, 'P1', '2026-01-01')).toBe(true);
        expect(canInstructAt(e, 'P2', '2026-01-01')).toBe(false);
    });

    it('VS sem a habilitação de instrutor não instrui', () => {
        expect(canInstructAt(emp(base, avals, false), 'P1', '2026-01-01')).toBe(false);
    });
});

describe('getReviewInfo', () => {
    it('a conversão automática não conta como revisão', () => {
        const e = emp([], [avaliacao('P1', 'VO', '2020-01-01', { assessedByName: AVALIADOR_MIGRACAO, createdAt: '2026-09-24T00:00:00Z' })]);
        expect(getReviewInfo(e, '2026-10-01').status).toBe('nunca');
    });

    it('vence depois de um ano', () => {
        const e = emp([], [avaliacao('P1', 'VS', '2025-01-01', { createdAt: '2025-01-10T12:00:00Z' })]);
        expect(getReviewInfo(e, '2026-01-09')).toEqual({ status: 'em_dia', ultima: '2025-01-10' });
        expect(getReviewInfo(e, '2026-01-12').status).toBe('vencida');
    });
});

describe('planejarAvaliacao — invariante nível >= VO <=> CONHECIMENTO', () => {
    it('subir para VO cria o CONHECIMENTO', () => {
        expect(planejarAvaliacao(emp([], []), 'P1', 'VO', '2026-01-01')).toEqual({ criarConhecimento: true });
    });

    it('subir de VO para VS não mexe no CONHECIMENTO', () => {
        expect(planejarAvaliacao(emp([conhece('P1', '2020-01-01')], []), 'P1', 'VS', '2026-01-01'))
            .toEqual({ criarConhecimento: false });
    });

    it('cair para VE encerra o CONHECIMENTO na véspera', () => {
        const k = conhece('P1', '2020-01-01');
        expect(planejarAvaliacao(emp([k], []), 'P1', 'VE', '2026-03-01'))
            .toEqual({ criarConhecimento: false, encerrarConhecimento: { record: k, endDate: '2026-02-28' } });
    });

    it('cair para VB no dia em que o CONHECIMENTO começa o exclui', () => {
        const k = conhece('P1', '2026-03-01');
        expect(planejarAvaliacao(emp([k], []), 'P1', 'VB', '2026-03-01'))
            .toEqual({ criarConhecimento: false, excluirConhecimento: k });
    });
});

describe('atLeast', () => {
    it('ordena VB < VE < VO < VS < VP e recusa null', () => {
        expect(atLeast('VO', 'VO')).toBe(true);
        expect(atLeast('VE', 'VO')).toBe(false);
        expect(atLeast('VP', 'VS')).toBe(true);
        expect(atLeast(null, 'VB')).toBe(false);
    });
});

describe('isSystemEmployee — o SYS fica fora do Mapa', () => {
    const setor = '1d2815e4-ef67-4f23-89a1-d8b948f5c4b7';
    const base = { sectorId: setor, name: 'FULANO', shortName: 'FULANO' };

    it('reconhece o empregado técnico pelo id do setor, mesmo renomeado', () => {
        expect(isSystemEmployee({ ...base, id: getSectorSystemIds(setor).EMPLOYEE_SYSTEM })).toBe(true);
    });

    it('reconhece pelo nome SYS/SYSTEM', () => {
        expect(isSystemEmployee({ ...base, id: 'x', shortName: 'SYS' })).toBe(true);
        expect(isSystemEmployee({ ...base, id: 'x', name: 'SYSTEM' })).toBe(true);
    });

    it('não confunde um empregado de verdade', () => {
        expect(isSystemEmployee({ ...base, id: 'b7c1a0de-0000-4000-8000-000000000002' })).toBe(false);
    });
});

describe('reconciliarConhecimento — editar/excluir mantém nível >= VO <=> CONHECIMENTO', () => {
    const HOJE = '2026-09-24';

    it('excluir o VB que encerrou o conhecimento reabre o conhecimento', () => {
        const k = conhece('P1', '2010-01-01', '2026-02-28');
        const vs = avaliacao('P1', 'VS', '2012-01-01');
        const vb = avaliacao('P1', 'VB', '2026-03-01');
        const e = emp([k], [vs, vb]);
        expect(reconciliarConhecimento(e, 'P1', [vs], HOJE)).toEqual({ reabrirConhecimento: k });
    });

    it('editar VS para VE encerra o conhecimento na véspera', () => {
        const k = conhece('P1', '2010-01-01');
        const vs = avaliacao('P1', 'VS', '2012-01-01');
        const e = emp([k], [vs]);
        expect(reconciliarConhecimento(e, 'P1', [{ ...vs, level: 'VE' }], HOJE))
            .toEqual({ encerrarConhecimento: { record: k, endDate: '2011-12-31' }, excluirConhecimento: undefined });
    });

    it('excluir o único VO não mexe: o conhecimento segue valendo como VO', () => {
        const k = conhece('P1', '2020-01-01');
        const vo = avaliacao('P1', 'VO', '2020-01-01');
        expect(reconciliarConhecimento(emp([k], [vo]), 'P1', [], HOJE)).toEqual({});
    });

    it('corrigir a data de um VS antigo não ressuscita conhecimento encerrado à mão', () => {
        const k = conhece('P1', '2010-01-01', '2020-06-30');
        const vs = avaliacao('P1', 'VS', '2012-01-01');
        expect(reconciliarConhecimento(emp([k], [vs]), 'P1', [{ ...vs, effectiveDate: '2013-01-01' }], HOJE)).toEqual({});
    });

    it('trocar VE por VO sem conhecimento anterior cria um a partir da avaliação', () => {
        const ve = avaliacao('P1', 'VE', '2026-01-10');
        expect(reconciliarConhecimento(emp([], [ve]), 'P1', [{ ...ve, level: 'VO' }], HOJE))
            .toEqual({ criarConhecimentoDesde: '2026-01-10' });
    });
});

describe('duração e horas no posto (mesma conta do perfil)', () => {
    it('conta meses corridos, descontando o mês incompleto', () => {
        expect(mesesDesde('2025-10-01', '2026-09-24')).toBe(11);
        expect(mesesDesde('2025-10-25', '2026-09-24')).toBe(10);
        expect(mesesDesde('2026-10-01', '2026-09-24')).toBe(0);
    });

    it('multiplica alocações pela duração média dos turnos', () => {
        expect(horasNoPosto(110, [{ duration: 12 }, { duration: 12 }])).toBe(1320);
        expect(horasNoPosto(10, [])).toBe(80);
    });
});

describe('niveisPermitidos — sem conhecimento ativo, só VB/VE', () => {
    const posto = { id: 'st-1', name: 'P1' };
    const treino = { id: 't', type: 'TREINAMENTO', value: 'TREINAMENTO', startDate: '2026-05-18', details: JSON.stringify({ station_id: 'st-1' }) } as EmployeeRecord;

    it('com conhecimento ativo, qualquer nível', () => {
        expect(niveisPermitidos(emp([conhece('P1', '2020-01-01')], []), posto, '2026-09-24')).toEqual(['VB', 'VE', 'VO', 'VS', 'VP']);
    });

    it('só em treinamento, VB ou VE', () => {
        expect(niveisPermitidos(emp([treino], []), posto, '2026-09-24')).toEqual(['VB', 'VE']);
    });

    it('sem vínculo nenhum, também VB ou VE', () => {
        expect(niveisPermitidos(emp([], []), posto, '2026-09-24')).toEqual(['VB', 'VE']);
    });

    it('conhecimento encerrado não conta: VB ou VE', () => {
        expect(niveisPermitidos(emp([conhece('P1', '2010-01-01', '2020-01-01')], []), posto, '2026-09-24')).toEqual(['VB', 'VE']);
    });
});

describe('conhecimento encerrado', () => {
    it('acha o mais recente que já terminou, se não houver ativo', () => {
        const velho = conhece('P1', '2010-01-01', '2015-12-31');
        const recente = conhece('P1', '2018-01-01', '2025-06-30');
        expect(getEndedKnowledgeRecord(emp([velho, recente], []), 'P1', '2026-09-24')).toBe(recente);
    });

    it('com um ativo, não há encerrado a sinalizar', () => {
        expect(getEndedKnowledgeRecord(emp([conhece('P1', '2010-01-01', '2015-12-31'), conhece('P1', '2016-01-01')], []), 'P1', '2026-09-24')).toBeUndefined();
    });

    it('categoriaDaCelula: nível, encerrado ou sem nível', () => {
        expect(categoriaDaCelula(emp([conhece('P1', '2020-01-01')], []), 'P1', '2026-09-24')).toBe('VO');
        expect(categoriaDaCelula(emp([conhece('P1', '2020-01-01', '2025-01-01')], []), 'P1', '2026-09-24')).toBe('ENCERRADO');
        expect(categoriaDaCelula(emp([], []), 'P1', '2026-09-24')).toBe('SEM_NIVEL');
    });
});

describe('comPromocaoAutomatica (VO → VS pelo prazo do posto)', () => {
    const anos = new Map([['P1', 3]]);
    const comAuto = (e: Employee) => ({ ...e, proficiency: comPromocaoAutomatica(e, e.proficiency || [], anos) });

    it('CONHECIMENTO sem avaliação vira VS quando completa o prazo', () => {
        const e = comAuto(emp([conhece('P1', '2020-01-10')], []));
        expect(getProficiencyLevel(e, 'P1', '2023-01-09')).toBe('VO');
        expect(getProficiencyLevel(e, 'P1', '2023-01-10')).toBe('VS');
    });

    it('conta a partir da avaliação VO mais recente', () => {
        const e = comAuto(emp([conhece('P1', '2010-01-01')], [avaliacao('P1', 'VO', '2025-06-01')]));
        expect(getProficiencyLevel(e, 'P1', '2026-09-25')).toBe('VO');
        expect(getProficiencyLevel(e, 'P1', '2028-06-01')).toBe('VS');
    });

    it('gravar VO segura em VO e reinicia a contagem (é o "excluir" da automática)', () => {
        const e = comAuto(emp([conhece('P1', '2020-01-01')], [avaliacao('P1', 'VO', '2023-01-01')]));
        expect(getProficiencyLevel(e, 'P1', '2024-01-01')).toBe('VO');
        expect(getProficiencyLevel(e, 'P1', '2026-01-01')).toBe('VS');
    });

    it('avaliação manual depois da passagem vale por cima', () => {
        const e = comAuto(emp([conhece('P1', '2020-01-01')], [avaliacao('P1', 'VP', '2024-01-01')]));
        expect(getProficiencyLevel(e, 'P1', '2023-06-01')).toBe('VS');
        expect(getProficiencyLevel(e, 'P1', '2024-06-01')).toBe('VP');
    });

    it('VO que não durou o prazo não gera passagem', () => {
        const e = comAuto(emp([conhece('P1', '2020-01-01')], [avaliacao('P1', 'VO', '2020-01-01'), avaliacao('P1', 'VB', '2021-01-01')]));
        expect((e.proficiency || []).some(a => a.automatica)).toBe(false);
    });

    it('prazo 0 desliga a passagem', () => {
        const e = emp([conhece('P1', '2000-01-01')], []);
        expect(comPromocaoAutomatica(e, [], new Map([['P1', 0]]))).toHaveLength(0);
    });

    it('sem CONHECIMENTO ativo a passagem não habilita ninguém', () => {
        const e = comAuto(emp([conhece('P1', '2020-01-01', '2021-01-01')], []));
        expect(getProficiencyLevel(e, 'P1', '2026-01-01')).toBeNull();
    });

    it('não conta como revisão do mapa', () => {
        const e = comAuto(emp([conhece('P1', '2020-01-01')], []));
        expect(getReviewInfo(e, '2026-01-01').status).toBe('nunca');
    });

    it('rebaixar o VO de origem para VB encerra o CONHECIMENTO mesmo com a VS calculada na lista', () => {
        const vo = avaliacao('P1', 'VO', '2020-01-01');
        const e = comAuto(emp([conhece('P1', '2020-01-01')], [vo]));
        const depois = (e.proficiency || []).map(a => (a.id === vo.id ? { ...a, level: 'VB' as ProficiencyLevel } : a));
        const plano = reconciliarConhecimento(e, 'P1', depois, '2026-01-01');
        expect(plano.encerrarConhecimento || plano.excluirConhecimento).toBeTruthy();
    });
});
