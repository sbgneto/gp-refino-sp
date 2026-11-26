import { describe, it, expect } from 'vitest';
import { analisarResilienciaDoGrupo, encaixarNoGrupo, MembroResiliencia, pontuarGrupo, PostoResiliencia, sugerirMudancasDeGrupo, sugerirPromocoesVS, sugerirTreinamentos, mediaDasPontuacoes, avaliarMudancaDeGrupo, avaliarTreinamento, impactoDeEntrada, candidatosAoAdm } from './groupResilience';

const posto = (id: string, vagas: number, exigeExperiente = false): PostoResiliencia => ({ stationId: id, stationName: id, vagas, exigeExperiente });
const membro = (id: string, sabe: string[], experienteEm: string[] = []): MembroResiliencia =>
    ({ id, nome: id, sabe: new Set(sabe), experienteEm: new Set(experienteEm) });
const de = (r: ReturnType<typeof analisarResilienciaDoGrupo>, id: string) => r.membros.find(m => m.id === id)!;

describe('analisarResilienciaDoGrupo', () => {
    it('ausência de quem tem substituto é absorvida; a do único que sabe, não', () => {
        const r = analisarResilienciaDoGrupo(
            [posto('A', 1), posto('B', 1)],
            [membro('X', ['A']), membro('Y', ['A']), membro('Z', ['B'])]
        );
        expect(r.cobertasBase).toBe(2);
        expect(de(r, 'X').descobertas).toBe(0);
        expect(de(r, 'Z')).toMatchObject({ descobertas: 1, podemFicarDescobertos: ['B'], unicoEm: ['B'] });
        expect(r.ausencia1).toEqual({ absorvidas: 2, total: 3 });
    });

    it('lista todos os postos que o remanejamento pode deixar vazios', () => {
        // Sem P, Q (A, B) e R (B, C) cobrem duas das três vagas, e qualquer um dos
        // três postos pode ser o que fica vazio.
        const r = analisarResilienciaDoGrupo(
            [posto('A', 1), posto('B', 1), posto('C', 1)],
            [membro('P', ['A', 'B', 'C']), membro('Q', ['A', 'B']), membro('R', ['B', 'C'])]
        );
        expect(de(r, 'P').descobertas).toBe(1);
        expect(de(r, 'P').podemFicarDescobertos.sort()).toEqual(['A', 'B', 'C']);
    });

    it('mapa de pares: a diagonal é a falta sozinha, fora dela a falta da dupla', () => {
        const r = analisarResilienciaDoGrupo(
            [posto('A', 1), posto('B', 1)],
            [membro('P', ['A', 'B']), membro('Q', ['A']), membro('R', ['B']), membro('S', ['B'])]
        );
        // Ninguém quebra sozinho; P+Q juntos descobrem A.
        expect(r.pares.map((linha, i) => linha[i])).toEqual([0, 0, 0, 0]);
        expect(r.pares[0][1]).toBe(1);
        expect(r.pares[1][0]).toBe(1);
        expect(r.pares[2][3]).toBe(0);
        expect(r.ausencia2).toEqual({ absorvidas: 5, total: 6 });
        expect(r.detalhar(['P', 'Q'])).toEqual(['A']);
        expect(r.detalhar(['R', 'S'])).toEqual([]);
    });

    it('falta de base não é atribuída a ninguém', () => {
        const r = analisarResilienciaDoGrupo(
            [posto('A', 2), posto('B', 1)],
            [membro('X', ['A']), membro('Y', ['A']), membro('W', ['A'])]
        );
        expect(r.totalVagas).toBe(3);
        expect(r.cobertasBase).toBe(2);
        expect(r.membros.every(m => m.descobertas === 0)).toBe(true);
    });

    it('regra do experiente: posto que exige fica descoberto sem experiente', () => {
        const postos = [posto('A', 2, true)];
        const membros = [membro('VET', ['A'], ['A']), membro('N1', ['A']), membro('N2', ['A'])];
        const r = analisarResilienciaDoGrupo(postos, membros);
        expect(de(r, 'VET')).toMatchObject({ descobertas: 1, podemFicarDescobertos: ['A (experiente)'], unicoExperienteEm: ['A'] });
        expect(de(r, 'N1').descobertas).toBe(0);

        // Sem a regra, os dois novatos cobrem o posto
        const semRegra = analisarResilienciaDoGrupo([posto('A', 2)], membros);
        expect(de(semRegra, 'VET').descobertas).toBe(0);
    });
});

describe('pontuarGrupo', () => {
    it('dá os mesmos percentuais da análise completa (atalhos são exatos)', () => {
        let seed = 42;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const ids = ['S', 'A', 'B', 'C', 'D', 'E'];
        for (let caso = 0; caso < 40; caso++) {
            const exp = caso % 2 === 1;
            const postos = ids.map((id, k) => posto(id, k === 0 ? 1 : 2, exp && k > 0));
            const membros = Array.from({ length: 6 + (caso % 10) }, (_, i) => {
                const sabe = ids.filter(() => rnd() < 0.35);
                return membro(`M${i}`, sabe, sabe.filter(() => rnd() < 0.6));
            });
            const r = analisarResilienciaDoGrupo(postos, membros);
            const p = pontuarGrupo(postos, membros);
            expect(p.cobertas).toBe(r.cobertasBase);
            expect(p.pct1).toBeCloseTo((r.ausencia1.absorvidas / r.ausencia1.total) * 100);
            expect(p.pct2).toBeCloseTo((r.ausencia2.absorvidas / r.ausencia2.total) * 100);
        }
    });
});

describe('sugerirMudancasDeGrupo', () => {
    it('sugere a troca que dá reserva aos dois grupos', () => {
        // G1 tem três de A e um só de B; G2 o contrário.
        const postos = [posto('A', 1), posto('B', 1)];
        const grupos = [
            { code: 'G1', membros: [membro('A1', ['A']), membro('A2', ['A']), membro('A4', ['A']), membro('B1', ['B'])] },
            { code: 'G2', membros: [membro('B2', ['B']), membro('B3', ['B']), membro('B4', ['B']), membro('A3', ['A'])] },
        ];
        const sugestoes = sugerirMudancasDeGrupo(postos, grupos);
        // Os três "A" do G1 são intercambiáveis: uma sugestão só, não três
        expect(sugestoes).toHaveLength(1);
        const [melhor] = sugestoes;
        expect(melhor.tipo).toBe('troca');
        expect(['A1', 'A2', 'A4']).toContain(melhor.pessoaA.id);
        expect(['B2', 'B3', 'B4']).toContain(melhor.pessoaB!.id);
        expect(melhor.antes.G1).toMatchObject({ pct1: 75, pct2: 50 });
        expect(melhor.depois.G1.pct1).toBe(100);
        expect(melhor.ganho).toBeGreaterThan(0);
    });

    it('não sugere nada quando não há ganho', () => {
        const postos = [posto('A', 1)];
        const grupos = [
            { code: 'G1', membros: [membro('X', ['A']), membro('Y', ['A'])] },
            { code: 'G2', membros: [membro('Z', ['A']), membro('W', ['A'])] },
        ];
        expect(sugerirMudancasDeGrupo(postos, grupos)).toEqual([]);
    });

    it('mudança sem troca só do grupo maior para o menor (2+ de diferença)', () => {
        const postos = [posto('A', 1), posto('B', 1)];
        const grupos = [
            { code: 'G1', membros: [membro('A1', ['A']), membro('A2', ['A']), membro('A4', ['A']), membro('B1', ['B']), membro('B2', ['B'])] },
            { code: 'G2', membros: [membro('A3', ['A']), membro('B3', ['B']), membro('B4', ['B'])] },
        ];
        const sugestoes = sugerirMudancasDeGrupo(postos, grupos);
        expect(sugestoes.some(s => s.tipo === 'mudanca' && s.grupoA === 'G1' && s.grupoB === 'G2')).toBe(true);
        expect(sugestoes.some(s => s.tipo === 'mudanca' && s.grupoA === 'G2')).toBe(false);
    });
});

describe('encaixarNoGrupo', () => {
    it('mantém quem já está bem encaixado e remaneja o mínimo para o novato', () => {
        const vagas = [{ key: 'A0', stationId: 'A' }, { key: 'B0', stationId: 'B' }];
        // P está em A e também sabe B; o novo N só sabe A → P passa para B
        const r = encaixarNoGrupo(vagas, { A0: 'P' }, [membro('P', ['A', 'B']), membro('N', ['A'])]);
        expect(r.celulas).toEqual({ A0: 'N', B0: 'P' });
        expect(r.sobra).toEqual([]);

        const fica = encaixarNoGrupo(vagas, { A0: 'P', B0: 'Q' }, [membro('P', ['A', 'B']), membro('Q', ['B']), membro('R', ['A'])]);
        expect(fica.celulas).toEqual({ A0: 'P', B0: 'Q' });
        expect(fica.sobra).toEqual(['R']);
    });
});

describe('sugerirTreinamentos', () => {
    it('aponta o conhecimento que dá reserva ao posto sem substituto', () => {
        // Só Z sabe B: treinar X ou Y em B cria a reserva; treinar Z em A também ajuda
        const postos = [posto('A', 1), posto('B', 1)];
        const grupos = [{ code: 'G1', membros: [membro('X', ['A']), membro('Y', ['A']), membro('Z', ['B'])] }];
        const [melhor, ...resto] = sugerirTreinamentos(postos, grupos);
        expect(melhor.posto.stationId).toBe('B');
        expect(['X', 'Y']).toContain(melhor.pessoa.id);
        expect(melhor.antes.pct1).toBeCloseTo(200 / 3);
        expect(melhor.depois.pct1).toBe(100);
        // X e Y têm o mesmo perfil: uma sugestão só para "treinar em B"
        expect(resto.filter(s => s.posto.stationId === 'B')).toHaveLength(0);
    });

    it('treinamento não torna experiente', () => {
        const postos = [posto('A', 2, true)];
        const grupos = [{ code: 'G1', membros: [membro('VET', ['A'], ['A']), membro('N1', ['A']), membro('N2', [])] }];
        // N2 aprender A não cria outro experiente: VET continua insubstituível
        const s = sugerirTreinamentos(postos, grupos).find(x => x.pessoa.id === 'N2');
        expect(s?.depois.pct1 ?? 0).toBeLessThan(100);
    });
});

describe('sugerirPromocoesVS', () => {
    it('aponta o VO cuja passagem a VS tira o posto da dependência de um só experiente', () => {
        const postos = [posto('A', 2, true)];
        const grupos = [{ code: 'G1', membros: [membro('VET', ['A'], ['A']), membro('VO1', ['A']), membro('VO2', ['A'])] }];
        const [s, ...resto] = sugerirPromocoesVS(postos, grupos);
        expect(['VO1', 'VO2']).toContain(s.pessoa.id);
        expect(s.antes.pct1).toBeCloseTo(200 / 3);
        expect(s.depois.pct1).toBe(100);
        // VO1 e VO2 têm o mesmo perfil: uma sugestão só
        expect(resto).toHaveLength(0);
    });

    it('sem a regra do experiente não há o que sugerir', () => {
        const grupos = [{ code: 'G1', membros: [membro('VET', ['A'], ['A']), membro('VO1', ['A'])] }];
        expect(sugerirPromocoesVS([posto('A', 2)], grupos)).toEqual([]);
    });

    it('não sugere quem não sabe o posto (isso é treinamento)', () => {
        const grupos = [{ code: 'G1', membros: [membro('VET', ['A'], ['A']), membro('N', []), membro('VO', ['A'])] }];
        expect(sugerirPromocoesVS([posto('A', 2, true)], grupos).map(s => s.pessoa.id)).not.toContain('N');
    });
});

describe('mediaDasPontuacoes', () => {
    it('cada grupo pesa igual; geral é a média de falta de 1 e de 2', () => {
        const m = mediaDasPontuacoes([
            { cobertas: 13, pct1: 100, pct2: 80 },
            { cobertas: 13, pct1: 50, pct2: 20 },
        ])!;
        expect(m).toEqual({ falta1: 75, falta2: 50, geral: 62.5, grupos: 2 });
        expect(mediaDasPontuacoes([])).toBeNull();
    });
});

describe('simulação livre', () => {
    const postos = [posto('A', 1), posto('B', 1)];
    const grupos = () => [
        { code: 'G1', membros: [membro('A1', ['A']), membro('A2', ['A']), membro('A4', ['A']), membro('B1', ['B'])] },
        { code: 'G2', membros: [membro('B2', ['B']), membro('B3', ['B']), membro('B4', ['B']), membro('A3', ['A'])] },
    ];

    it('troca escolhida à mão: mostra o ganho', () => {
        const r = avaliarMudancaDeGrupo(postos, grupos(), 'A1', 'G2', 'B2')!;
        expect(r.tipo).toBe('troca');
        expect(r.ganho).toBeGreaterThan(0);
        expect(r.perdeCobertura).toBe(false);
    });

    it('troca que piora também é devolvida, com a perda de cobertura sinalizada', () => {
        // Tirar o único B do G1 sem trazer ninguém descobre o posto B
        const r = avaliarMudancaDeGrupo(postos, grupos(), 'B1', 'G2')!;
        expect(r.tipo).toBe('mudanca');
        expect(r.perdeCobertura).toBe(true);
        expect(r.depois.G1.cobertas).toBe(1);
    });

    it('destino inválido: mesmo grupo ou pessoa B fora do destino', () => {
        expect(avaliarMudancaDeGrupo(postos, grupos(), 'A1', 'G1')).toBeNull();
        expect(avaliarMudancaDeGrupo(postos, grupos(), 'A1', 'G2', 'A2')).toBeNull();
    });

    it('treinamento escolhido à mão: devolve até ganho zero; null se já sabe', () => {
        const util = avaliarTreinamento(postos, grupos(), 'A1', 'B')!;
        expect(util.ganho).toBeGreaterThan(0);
        expect(util.depois.pct1).toBe(100);
        const semEfeito = avaliarTreinamento([posto('A', 1), posto('B', 1)], [{ code: 'G', membros: [membro('X', ['A']), membro('Y', ['B']), membro('Z', ['A', 'B'])] }], 'X', 'B')!;
        expect(semEfeito).not.toBeNull();
        expect(avaliarTreinamento(postos, grupos(), 'A1', 'A')).toBeNull();
    });
});

describe('impactoDeEntrada', () => {
    const postos = [posto('A', 1), posto('B', 1)];
    const grupos = [
        { code: 'G1', membros: [membro('a1', ['A']), membro('b1', ['B'])] },
        { code: 'G2', membros: [membro('a2', ['A', 'B']), membro('x2', ['A', 'B']), membro('y2', ['A', 'B'])] },
    ];

    it('mede o ganho no grupo e o mesmo ganho dividido pelos grupos na média do Draft', () => {
        const [g1, g2] = impactoDeEntrada(postos, grupos, membro('novo', ['A', 'B']));
        // G1 frágil (nenhuma falta absorvida) passa a absorver qualquer falta de 1.
        expect(g1.antes.pct1).toBe(0);
        expect(g1.depois.pct1).toBe(100);
        expect(g1.noGeral.falta1).toBe(50);
        expect(g1.noGeral.geral).toBeCloseTo(((g1.depois.pct1 + g1.depois.pct2) / 2 - (g1.antes.pct1 + g1.antes.pct2) / 2) / 2);
        expect(g2.antes.pct1).toBe(100);
        expect(g2.noGeral.falta1).toBe(0);
    });

    it('a média depois da entrada bate com mediaDasPontuacoes recalculada', () => {
        const novo = membro('novo', ['A']);
        const [g1] = impactoDeEntrada(postos, grupos, novo);
        const antes = mediaDasPontuacoes(grupos.map(g => pontuarGrupo(postos, g.membros)))!;
        const depois = mediaDasPontuacoes([pontuarGrupo(postos, [...grupos[0].membros, novo]), pontuarGrupo(postos, grupos[1].membros)])!;
        expect(g1.noGeral.geral).toBeCloseTo(depois.geral - antes.geral);
        expect(g1.noGeral.falta2).toBeCloseTo(depois.falta2 - antes.falta2);
    });

    it('conta a vaga que passa a ser coberta', () => {
        const [g] = impactoDeEntrada(postos, [{ code: 'G1', membros: [membro('a1', ['A'])] }], membro('b', ['B']));
        expect(g.vagasCobertas).toBe(1);
    });
});

describe('candidatosAoAdm', () => {
    it('põe primeiro quem sai sem custo e por último quem deixa vaga descoberta', () => {
        const postos = [posto('A', 1), posto('B', 1)];
        const lista = candidatosAoAdm(postos, [
            { code: 'G1', membros: [membro('a', ['A']), membro('b', ['B']), membro('ab', ['A', 'B']), membro('ab2', ['A', 'B'])] },
        ]);
        expect(lista).toHaveLength(4);
        expect(lista.every(c => !c.perdeCobertura)).toBe(true);
        const ultimo = candidatosAoAdm(postos, [{ code: 'G1', membros: [membro('a', ['A']), membro('b', ['B'])] }]);
        expect(ultimo.every(c => c.perdeCobertura)).toBe(true);
        // A vaga do que saiu já falta (1 falta = 0%), e o outro, faltando, descobre mais uma.
        expect(ultimo.every(c => c.depois.pct1 === 0 && c.depois.pct2 === 0)).toBe(true);
        for (let i = 1; i < lista.length; i++) expect(lista[i - 1].noGeral.geral).toBeGreaterThanOrEqual(lista[i].noGeral.geral);
    });

    it('ignora grupo vazio e mede o custo contra a média de todos os grupos', () => {
        const postos = [posto('A', 1)];
        const lista = candidatosAoAdm(postos, [
            { code: 'G1', membros: [membro('a', ['A']), membro('a2', ['A'])] },
            { code: 'G2', membros: [] },
        ]);
        expect(lista.map(c => c.grupo)).toEqual(['G1', 'G1']);
        // G1 absorvia 100% da falta de 1; sem um deles, 0% — metade disso na média de 2 grupos.
        expect(lista[0].noGeral.falta1).toBe(-50);
        expect(lista[0].perdeCobertura).toBe(false);
    });
});

it('simulação livre: o grupo que perde vaga tem a falta de 1 em 0%', () => {
    const postos = [posto('A', 1), posto('B', 1)];
    const r = avaliarMudancaDeGrupo(postos, [
        { code: 'G1', membros: [membro('a', ['A']), membro('b', ['B']), membro('b2', ['B'])] },
        { code: 'G2', membros: [] },
    ], 'a', 'G2')!;
    expect(r.perdeCobertura).toBe(true);
    // Sem 'a' a vaga A já falta; 'b' e 'b2' se cobrem, então mais uma falta é absorvida.
    expect(r.depois.G1).toMatchObject({ pct1: 0, pct2: 100 });
});

describe('vaga descoberta conta como falta que já aconteceu', () => {
    const postos = [posto('A', 1), posto('B', 1)];

    it('1 vaga descoberta: falta de 1 = 0%, falta de 2 = quem sobra absorve mais uma', () => {
        // Ninguém sabe B. 'a' e 'a2' se cobrem em A.
        const p = pontuarGrupo(postos, [membro('a', ['A']), membro('a2', ['A'])]);
        expect(p).toEqual({ cobertas: 1, pct1: 0, pct2: 100 });
        const c = analisarResilienciaDoGrupo(postos, [membro('a', ['A']), membro('a2', ['A'])]);
        expect(c.ausencia1).toEqual({ absorvidas: 0, total: 2 });
        expect(c.ausencia2).toEqual({ absorvidas: 2, total: 2 });
    });

    it('2+ vagas descobertas: as duas já aconteceram', () => {
        expect(pontuarGrupo([posto('A', 1), posto('B', 1), posto('C', 1)], [membro('a', ['A']), membro('a2', ['A'])]))
            .toEqual({ cobertas: 1, pct1: 0, pct2: 0 });
    });

    it('grupo vazio com vaga é 0%, não 100%', () => {
        expect(pontuarGrupo(postos, [])).toEqual({ cobertas: 0, pct1: 0, pct2: 0 });
    });

    it('cartão e conta rápida dão o mesmo número com vaga descoberta', () => {
        for (let caso = 0; caso < 30; caso++) {
            const membros = Array.from({ length: 3 + (caso % 5) }, (_, i) =>
                membro(`m${i}`, ['A', 'B', 'C'].filter((_, k) => (i + k + caso) % 3 !== 0)));
            const ps = [posto('A', 2), posto('B', 1), posto('C', 1 + (caso % 2))];
            const r = analisarResilienciaDoGrupo(ps, membros);
            const q = pontuarGrupo(ps, membros);
            const pc = (a: { absorvidas: number; total: number }) => (a.total === 0 ? 100 : (a.absorvidas / a.total) * 100);
            expect(q.pct1).toBeCloseTo(pc(r.ausencia1));
            expect(q.pct2).toBeCloseTo(pc(r.ausencia2));
        }
    });

    it('a saída que deixa vaga descoberta derruba a falta de 1 a 0%', () => {
        // O caso do JOSE EDUARDO: único no posto, o grupo sem ele perde a vaga.
        const lista = candidatosAoAdm(postos, [
            { code: 'G1', membros: [membro('a', ['A']), membro('b', ['B']), membro('b2', ['B'])] },
        ]);
        const a = lista.find(c => c.pessoa.id === 'a')!;
        expect(a.antes.pct1).toBeGreaterThan(0);
        expect(a.depois.pct1).toBe(0);
        expect(a.noGeral.falta1).toBeLessThan(0);
        expect(lista[lista.length - 1].pessoa.id).toBe('a');
    });
});
