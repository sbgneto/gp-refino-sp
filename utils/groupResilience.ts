/**
 * Força de recomposição de um grupo do Draft Operacional.
 *
 * A pergunta é: se um (ou dois) empregados do grupo faltarem, os que sobram —
 * inclusive os Extras — conseguem cobrir todas as vagas dos postos, remanejando
 * quem for preciso? Isso é um emparelhamento máximo entre vagas e empregados
 * (cada empregado cobre no máximo uma vaga, e só de posto que sabe operar). O
 * número de vagas que ficam sem ninguém é o impacto da ausência.
 *
 * O impacto de cada pessoa é medido contra a composição completa: se o grupo
 * já não cobre tudo com todo mundo presente, a falta de base não é atribuída a
 * ninguém. Os percentuais, não: vaga descoberta é falta que já aconteceu (ver
 * `aplicarVagasDescobertas`).
 *
 * Com `exigeExperiente` no posto, uma das vagas dele só aceita quem é
 * experiente ali — que é exatamente "pelo menos um experiente no posto", a
 * trava da alocação automática da Escala Diária.
 */

export interface PostoResiliencia {
    stationId: string;
    stationName: string;
    vagas: number;
    /** Uma das vagas exige experiente no posto. */
    exigeExperiente?: boolean;
}

export interface MembroResiliencia {
    id: string;
    nome: string;
    /** IDs dos postos que o empregado pode cobrir. */
    sabe: ReadonlySet<string>;
    /** IDs dos postos em que é experiente (só conta com `exigeExperiente`). */
    experienteEm?: ReadonlySet<string>;
}

export interface ImpactoMembro {
    id: string;
    nome: string;
    /** Postos do grupo que ele sabe operar. */
    conhecimentos: number;
    /** Vagas que ficam sem cobertura se só ele faltar. */
    descobertas: number;
    /**
     * Postos que podem ficar sem cobertura. O remanejamento escolhe qual: são
     * as alternativas, não uma lista de todos que ficam vazios.
     */
    podemFicarDescobertos: string[];
    /** Postos em que é o único do grupo que sabe operar. */
    unicoEm: string[];
    /** Postos que exigem experiente em que é o único experiente do grupo. */
    unicoExperienteEm: string[];
}

export interface ResilienciaGrupo {
    totalVagas: number;
    /** Vagas cobertas com todo mundo presente. */
    cobertasBase: number;
    /** Na mesma ordem dos membros recebidos. */
    membros: ImpactoMembro[];
    /**
     * `pares[i][j]` = vagas sem cobertura (além da base) se `membros[i]` e
     * `membros[j]` faltarem juntos; a diagonal é a falta de um só.
     */
    pares: number[][];
    ausencia1: { absorvidas: number; total: number };
    ausencia2: { absorvidas: number; total: number };
    /**
     * Postos que podem ficar sem cobertura com esses ausentes. Sob demanda (ao
     * passar o mouse no mapa): calcular para todo par custaria um emparelhamento
     * por posto por par.
     */
    detalhar: (ausentes: string[]) => string[];
}

interface Vaga { stationId: string; stationName: string; experiente: boolean }
const chaveDaVaga = (v: Vaga) => `${v.stationId}|${v.experiente ? 'E' : 'N'}`;
const rotuloDaVaga = (v: Vaga) => (v.experiente ? `${v.stationName} (experiente)` : v.stationName);

const expandirVagas = (postos: PostoResiliencia[]): Vaga[] => {
    const vagas: Vaga[] = [];
    postos.forEach(p => {
        for (let i = 0; i < p.vagas; i++) {
            vagas.push({ stationId: p.stationId, stationName: p.stationName, experiente: !!p.exigeExperiente && i === 0 });
        }
    });
    return vagas;
};

const podeCobrir = (m: MembroResiliencia, v: Vaga) =>
    m.sabe.has(v.stationId) && (!v.experiente || !!m.experienteEm?.has(v.stationId));

/** Emparelhamento máximo vaga × empregado (caminhos aumentantes). */
const coberturaMaxima = (vagas: Vaga[], presentes: MembroResiliencia[]): number => {
    const vagaDoMembro = new Map<string, number>();
    const aumentar = (v: number, visitados: Set<string>): boolean => {
        for (const m of presentes) {
            if (visitados.has(m.id) || !podeCobrir(m, vagas[v])) continue;
            visitados.add(m.id);
            const atual = vagaDoMembro.get(m.id);
            if (atual === undefined || aumentar(atual, visitados)) {
                vagaDoMembro.set(m.id, v);
                return true;
            }
        }
        return false;
    };
    let cobertas = 0;
    vagas.forEach((_, v) => { if (aumentar(v, new Set())) cobertas++; });
    return cobertas;
};

/**
 * Postos que podem ser os descobertos: tirar uma vaga dele não muda quantas
 * vagas o grupo consegue cobrir — ou seja, existe remanejamento ótimo que o
 * deixa vazio.
 */
const alternativasDescobertas = (vagas: Vaga[], presentes: MembroResiliencia[], cobertas: number): string[] => {
    const vistas = new Set<string>();
    const rotulos: string[] = [];
    vagas.forEach((v, k) => {
        const chave = chaveDaVaga(v);
        if (vistas.has(chave)) return;
        vistas.add(chave);
        const semEla = vagas.filter((_, i) => i !== k);
        if (coberturaMaxima(semEla, presentes) === cobertas) rotulos.push(rotuloDaVaga(v));
    });
    return rotulos;
};

/**
 * Vaga descoberta com todos presentes conta como falta que JÁ aconteceu
 * (alguém saiu do grupo, ou ninguém sabe o posto). A régua é sempre o total de
 * vagas, nunca a cobertura do próprio grupo — senão quem sai deixando vaga
 * rebaixava a meta e a saída parecia fortalecer o grupo.
 *
 * - nenhuma vaga descoberta: falta de 1 e de 2 como de costume;
 * - 1 descoberta: a falta de 1 já está acontecendo (0%), e a falta de 2 é a
 *   de mais uma pessoa além dela — quantos, faltando sozinhos, não descobrem
 *   outra vaga;
 * - 2+ descobertas: as duas já aconteceram (0%).
 *
 * `absorvidas1`/`absorvidas2` são contados contra a cobertura do grupo
 * (vagas a mais além das que já faltam). Única dona da regra: o cartão
 * (`analisarResilienciaDoGrupo`) e a conta rápida (`pontuarGrupo`) passam por
 * aqui, e por isso cabeçalho, cartões e listas de impacto dão o mesmo número.
 */
const aplicarVagasDescobertas = (
    descobertas: number,
    n: number,
    absorvidas1: number,
    absorvidas2: number
): { ausencia1: { absorvidas: number; total: number }; ausencia2: { absorvidas: number; total: number } } => {
    const duplas = (n * (n - 1)) / 2;
    if (descobertas <= 0) return { ausencia1: { absorvidas: absorvidas1, total: n }, ausencia2: { absorvidas: absorvidas2, total: duplas } };
    // Grupo vazio com vaga: total 1 para dar 0%, e não os 100% de "0 de 0".
    const t = Math.max(n, 1);
    if (descobertas === 1) return { ausencia1: { absorvidas: 0, total: t }, ausencia2: { absorvidas: absorvidas1, total: t } };
    return { ausencia1: { absorvidas: 0, total: t }, ausencia2: { absorvidas: 0, total: Math.max(duplas, 1) } };
};

export const analisarResilienciaDoGrupo = (
    postos: PostoResiliencia[],
    membros: MembroResiliencia[]
): ResilienciaGrupo => {
    const postosAtivos = postos.filter(p => p.vagas > 0);
    const vagas = expandirVagas(postosAtivos);
    const semAusentes = (ausentes: string[]) => membros.filter(m => !ausentes.includes(m.id));

    const base = coberturaMaxima(vagas, membros);
    const perda = (ausentes: string[]) => {
        const presentes = semAusentes(ausentes);
        const cobertas = coberturaMaxima(vagas, presentes);
        return { descobertas: Math.max(0, base - cobertas), presentes, cobertas };
    };

    const quemSabe = new Map(postosAtivos.map(p => [p.stationId, membros.filter(m => m.sabe.has(p.stationId)).length]));
    const quemEExperiente = new Map(postosAtivos.map(p => [p.stationId, membros.filter(m => m.experienteEm?.has(p.stationId)).length]));

    const individuais = membros.map(m => perda([m.id]));
    const impactos: ImpactoMembro[] = membros.map((m, i) => {
        const r = individuais[i];
        return {
            id: m.id,
            nome: m.nome,
            conhecimentos: postosAtivos.filter(p => m.sabe.has(p.stationId)).length,
            descobertas: r.descobertas,
            podemFicarDescobertos: r.descobertas > 0 ? alternativasDescobertas(vagas, r.presentes, r.cobertas) : [],
            unicoEm: postosAtivos.filter(p => m.sabe.has(p.stationId) && quemSabe.get(p.stationId) === 1).map(p => p.stationName),
            unicoExperienteEm: postosAtivos
                .filter(p => p.exigeExperiente && m.experienteEm?.has(p.stationId) && quemEExperiente.get(p.stationId) === 1)
                .map(p => p.stationName),
        };
    });

    const n = membros.length;
    const pares: number[][] = Array.from({ length: n }, (_, i) => {
        const linha = new Array(n).fill(0);
        linha[i] = impactos[i].descobertas;
        return linha;
    });
    let duplasAbsorvidas = 0;
    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            const d = perda([membros[i].id, membros[j].id]).descobertas;
            pares[i][j] = d;
            pares[j][i] = d;
            if (d === 0) duplasAbsorvidas++;
        }
    }

    return {
        totalVagas: vagas.length,
        cobertasBase: base,
        membros: impactos,
        pares,
        ...aplicarVagasDescobertas(vagas.length - base, n, impactos.filter(m => m.descobertas === 0).length, duplasAbsorvidas),
        detalhar: ausentes => {
            const r = perda(ausentes);
            return r.descobertas > 0 ? alternativasDescobertas(vagas, r.presentes, r.cobertas) : [];
        },
    };
};

// ── Pontuação rápida e sugestões de mudança de grupo ──

export interface PontuacaoGrupo {
    /** Vagas cobertas com todos presentes. */
    cobertas: number;
    /** % de faltas de 1 pessoa absorvidas (0–100). */
    pct1: number;
    /** % de faltas de 2 pessoas absorvidas (0–100). */
    pct2: number;
}

const pct = (a: number, t: number) => (t === 0 ? 100 : (a / t) * 100);

/**
 * Mesmos `ausencia1`/`ausencia2` de `analisarResilienciaDoGrupo`, sem o
 * detalhe — é o que a busca de sugestões chama milhares de vezes. Os atalhos
 * são exatos: tirar gente nunca aumenta a cobertura, então dupla com alguém
 * que já quebra sozinho quebra; e se o remanejamento sem `i` não usa `j`, a
 * falta de `j` também é absorvida.
 */
export const pontuarGrupo = (postos: PostoResiliencia[], membros: MembroResiliencia[]): PontuacaoGrupo => {
    const vagas = expandirVagas(postos.filter(p => p.vagas > 0));
    const n = membros.length;
    const podem = vagas.map(v => membros.map((m, i) => (podeCobrir(m, v) ? i : -1)).filter(i => i >= 0));

    const casar = (ausente: boolean[]) => {
        const vagaDe: number[] = new Array(n).fill(-1);
        const aumentar = (v: number, visto: boolean[]): boolean => {
            for (const i of podem[v]) {
                if (ausente[i] || visto[i]) continue;
                visto[i] = true;
                if (vagaDe[i] === -1 || aumentar(vagaDe[i], visto)) { vagaDe[i] = v; return true; }
            }
            return false;
        };
        let cobertas = 0;
        for (let v = 0; v < vagas.length; v++) if (aumentar(v, new Array(n).fill(false))) cobertas++;
        return { cobertas, usa: vagaDe.map(v => v !== -1) };
    };

    const nenhum = new Array(n).fill(false);
    const base = casar(nenhum);
    const absorve: boolean[] = [];
    const usaSem: boolean[][] = [];
    for (let i = 0; i < n; i++) {
        if (!base.usa[i]) { absorve.push(true); usaSem.push(base.usa); continue; }
        const aus = [...nenhum]; aus[i] = true;
        const r = casar(aus);
        absorve.push(r.cobertas >= base.cobertas);
        usaSem.push(r.usa);
    }

    let duplas = 0;
    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            if (!absorve[i] || !absorve[j]) continue;
            if (!usaSem[i][j] || !usaSem[j][i]) { duplas++; continue; }
            const aus = [...nenhum]; aus[i] = true; aus[j] = true;
            if (casar(aus).cobertas >= base.cobertas) duplas++;
        }
    }

    const { ausencia1, ausencia2 } = aplicarVagasDescobertas(vagas.length - base.cobertas, n, absorve.filter(Boolean).length, duplas);
    return {
        cobertas: base.cobertas,
        pct1: pct(ausencia1.absorvidas, ausencia1.total),
        pct2: pct(ausencia2.absorvidas, ausencia2.total),
    };
};

export interface SugestaoDeGrupo {
    tipo: 'troca' | 'mudanca';
    /** Quem sai de `grupoA` para `grupoB`. */
    pessoaA: { id: string; nome: string };
    /** Na troca, quem sai de `grupoB` para `grupoA`. */
    pessoaB?: { id: string; nome: string };
    grupoA: string;
    grupoB: string;
    antes: Record<string, PontuacaoGrupo>;
    depois: Record<string, PontuacaoGrupo>;
    /** Aumento da soma de pct1 + pct2 dos dois grupos, em pontos percentuais. */
    ganho: number;
}

const somaDoGrupo = (p: PontuacaoGrupo) => p.pct1 + p.pct2;

/**
 * Procura trocas (uma pessoa de cada grupo) e mudanças de uma pessoa (só do
 * grupo com 2+ pessoas a mais para o menor, para não desequilibrar o efetivo)
 * que aumentam a soma dos percentuais de falta de 1 e de 2 dos dois grupos
 * envolvidos, sem que nenhum dos dois perca vaga coberta.
 *
 * Devolve as melhores, sem repetir pessoa, da maior para a menor.
 */
export const sugerirMudancasDeGrupo = (
    postos: PostoResiliencia[],
    grupos: { code: string; membros: MembroResiliencia[] }[],
    limite = 8
): SugestaoDeGrupo[] => {
    const atual = new Map(grupos.map(g => [g.code, pontuarGrupo(postos, g.membros)]));
    const candidatas: SugestaoDeGrupo[] = [];

    const avaliar = (
        tipo: SugestaoDeGrupo['tipo'],
        ga: { code: string; membros: MembroResiliencia[] },
        gb: { code: string; membros: MembroResiliencia[] },
        a: MembroResiliencia,
        b?: MembroResiliencia
    ) => {
        const novosA = ga.membros.filter(m => m.id !== a.id).concat(b ? [b] : []);
        const novosB = gb.membros.filter(m => !b || m.id !== b.id).concat([a]);
        const antesA = atual.get(ga.code)!;
        const antesB = atual.get(gb.code)!;
        const depoisA = pontuarGrupo(postos, novosA);
        if (depoisA.cobertas < antesA.cobertas) return;
        const depoisB = pontuarGrupo(postos, novosB);
        if (depoisB.cobertas < antesB.cobertas) return;
        const ganho = somaDoGrupo(depoisA) + somaDoGrupo(depoisB) - somaDoGrupo(antesA) - somaDoGrupo(antesB);
        if (ganho < 0.5) return;
        candidatas.push({
            tipo,
            pessoaA: { id: a.id, nome: a.nome },
            pessoaB: b ? { id: b.id, nome: b.nome } : undefined,
            grupoA: ga.code,
            grupoB: gb.code,
            antes: { [ga.code]: antesA, [gb.code]: antesB },
            depois: { [ga.code]: depoisA, [gb.code]: depoisB },
            ganho,
        });
    };

    for (let x = 0; x < grupos.length; x++) {
        for (let y = 0; y < grupos.length; y++) {
            if (x === y) continue;
            const ga = grupos[x];
            const gb = grupos[y];
            if (x < y) {
                // Troca: a mesma dupla vista uma vez só
                ga.membros.forEach(a => gb.membros.forEach(b => avaliar('troca', ga, gb, a, b)));
            }
            if (ga.membros.length - gb.membros.length >= 2) {
                ga.membros.forEach(a => avaliar('mudanca', ga, gb, a));
            }
        }
    }

    candidatas.sort((p, q) => q.ganho - p.ganho);
    // Pessoas com os mesmos postos são intercambiáveis: A1↔B2 e A2↔B3 seriam a
    // mesma sugestão repetida. Fica a primeira de cada perfil.
    const perfil = new Map(grupos.flatMap(g => g.membros).map(m => [
        m.id,
        `${[...m.sabe].sort().join(',')}/${[...(m.experienteEm ?? [])].sort().join(',')}`,
    ]));
    const usadas = new Set<string>();
    const vistas = new Set<string>();
    const escolhidas: SugestaoDeGrupo[] = [];
    for (const s of candidatas) {
        const ids = [s.pessoaA.id, s.pessoaB?.id].filter((id): id is string => !!id);
        if (ids.some(id => usadas.has(id))) continue;
        const assinatura = `${s.tipo}|${s.grupoA}|${s.grupoB}|${perfil.get(s.pessoaA.id)}|${s.pessoaB ? perfil.get(s.pessoaB.id) : ''}`;
        if (vistas.has(assinatura)) continue;
        vistas.add(assinatura);
        ids.forEach(id => usadas.add(id));
        escolhidas.push(s);
        if (escolhidas.length >= limite) break;
    }
    return escolhidas;
};

/**
 * Encaixa os membros de um grupo nas vagas do Draft mexendo o mínimo: parte de
 * quem já está numa vaga que sabe operar e só remaneja o necessário para cobrir
 * as vagas livres (caminhos aumentantes a partir do encaixe atual). Devolve
 * vaga → membro e quem sobrou (vai para Extra).
 */
export const encaixarNoGrupo = (
    vagas: { key: string; stationId: string }[],
    atual: Record<string, string>,
    membros: MembroResiliencia[]
): { celulas: Record<string, string>; sobra: string[] } => {
    const porId = new Map(membros.map(m => [m.id, m]));
    const membroDaVaga = new Map<string, string>();
    const vagaDoMembro = new Map<string, string>();
    const estacao = new Map(vagas.map(v => [v.key, v.stationId]));

    vagas.forEach(v => {
        const id = atual[v.key];
        const m = id ? porId.get(id) : undefined;
        if (m && m.sabe.has(v.stationId) && !vagaDoMembro.has(m.id)) {
            membroDaVaga.set(v.key, m.id);
            vagaDoMembro.set(m.id, v.key);
        }
    });

    const aumentar = (key: string, visto: Set<string>): boolean => {
        for (const m of membros) {
            if (visto.has(m.id) || !m.sabe.has(estacao.get(key)!)) continue;
            visto.add(m.id);
            const outra = vagaDoMembro.get(m.id);
            if (outra === undefined || aumentar(outra, visto)) {
                membroDaVaga.set(key, m.id);
                vagaDoMembro.set(m.id, key);
                return true;
            }
        }
        return false;
    };
    vagas.forEach(v => { if (!membroDaVaga.has(v.key)) aumentar(v.key, new Set()); });

    return {
        celulas: Object.fromEntries(membroDaVaga),
        sobra: membros.filter(m => !vagaDoMembro.has(m.id)).map(m => m.id),
    };
};

export interface SugestaoDeTreinamento {
    grupo: string;
    pessoa: { id: string; nome: string };
    posto: { stationId: string; stationName: string };
    antes: PontuacaoGrupo;
    depois: PontuacaoGrupo;
    /** Aumento de pct1 + pct2 do grupo, em pontos percentuais. */
    ganho: number;
}

/**
 * Qual conhecimento novo mais fortalece a recomposição: para cada pessoa e
 * cada posto que ela ainda não sabe, recalcula o grupo como se soubesse.
 * Treinamento dá conhecimento, não experiência — `experienteEm` não muda.
 *
 * Pessoas com os mesmos postos no mesmo grupo dão o mesmo resultado; fica uma
 * sugestão por perfil (as outras seriam a mesma linha com outro nome).
 */
export const sugerirTreinamentos = (
    postos: PostoResiliencia[],
    grupos: { code: string; membros: MembroResiliencia[] }[],
    limite = 30
): SugestaoDeTreinamento[] => {
    const ativos = postos.filter(p => p.vagas > 0);
    const todas: SugestaoDeTreinamento[] = [];

    grupos.forEach(g => {
        const antesDoGrupo = pontuarGrupo(postos, g.membros);
        const perfisVistos = new Set<string>();
        g.membros.forEach((m, idx) => {
            const perfil = `${[...m.sabe].sort().join(',')}/${[...(m.experienteEm ?? [])].sort().join(',')}`;
            if (perfisVistos.has(perfil)) return;
            perfisVistos.add(perfil);
            ativos.forEach(p => {
                if (m.sabe.has(p.stationId)) return;
                const treinado: MembroResiliencia = { ...m, sabe: new Set([...m.sabe, p.stationId]) };
                const membros = g.membros.map((x, i) => (i === idx ? treinado : x));
                const antes = antesDoGrupo;
                const depois = pontuarGrupo(postos, membros);
                const ganho = somaDoGrupo(depois) - somaDoGrupo(antes);
                if (ganho < 0.5) return;
                todas.push({
                    grupo: g.code,
                    pessoa: { id: m.id, nome: m.nome },
                    posto: { stationId: p.stationId, stationName: p.stationName },
                    antes,
                    depois,
                    ganho,
                });
            });
        });
    });

    return todas
        .sort((a, b) => b.ganho - a.ganho || a.grupo.localeCompare(b.grupo) || a.pessoa.nome.localeCompare(b.pessoa.nome))
        .slice(0, limite);
};

export type SugestaoDeProficiencia = SugestaoDeTreinamento;

/**
 * Qual passagem VO → VS mais fortalece a recomposição: para cada pessoa que
 * sabe operar um posto que exige experiente (`exigeExperiente`) mas ainda não
 * é experiente nele, recalcula o grupo como se fosse. Só tem efeito com a
 * regra do experiente ligada — sem ela nenhum posto exige experiente e a lista
 * sai vazia.
 */
export const sugerirPromocoesVS = (
    postos: PostoResiliencia[],
    grupos: { code: string; membros: MembroResiliencia[] }[],
    limite = 30
): SugestaoDeProficiencia[] => {
    const exigem = postos.filter(p => p.vagas > 0 && p.exigeExperiente);
    const todas: SugestaoDeProficiencia[] = [];

    grupos.forEach(g => {
        const antesDoGrupo = pontuarGrupo(postos, g.membros);
        const perfisVistos = new Set<string>();
        g.membros.forEach((m, idx) => {
            const perfil = `${[...m.sabe].sort().join(',')}/${[...(m.experienteEm ?? [])].sort().join(',')}`;
            if (perfisVistos.has(perfil)) return;
            perfisVistos.add(perfil);
            exigem.forEach(p => {
                if (!m.sabe.has(p.stationId) || m.experienteEm?.has(p.stationId)) return;
                const promovido: MembroResiliencia = { ...m, experienteEm: new Set([...(m.experienteEm ?? []), p.stationId]) };
                const antes = antesDoGrupo;
                const depois = pontuarGrupo(postos, g.membros.map((x, i) => (i === idx ? promovido : x)));
                const ganho = somaDoGrupo(depois) - somaDoGrupo(antes);
                if (ganho < 0.5) return;
                todas.push({
                    grupo: g.code,
                    pessoa: { id: m.id, nome: m.nome },
                    posto: { stationId: p.stationId, stationName: p.stationName },
                    antes,
                    depois,
                    ganho,
                });
            });
        });
    });

    return todas
        .sort((a, b) => b.ganho - a.ganho || a.grupo.localeCompare(b.grupo) || a.pessoa.nome.localeCompare(b.pessoa.nome))
        .slice(0, limite);
};

/**
 * Média simples dos percentuais entre os grupos (cada grupo pesa igual) — o
 * placar do setor. `geral` é a média de falta de 1 e de falta de 2.
 */
export const mediaDasPontuacoes = (pontuacoes: PontuacaoGrupo[]) => {
    if (pontuacoes.length === 0) return null;
    const media = (f: (p: PontuacaoGrupo) => number) => pontuacoes.reduce((s, p) => s + f(p), 0) / pontuacoes.length;
    const falta1 = media(p => p.pct1);
    const falta2 = media(p => p.pct2);
    return { falta1, falta2, geral: (falta1 + falta2) / 2, grupos: pontuacoes.length };
};

// ── Simulação livre: o usuário escolhe a mudança, a conta diz o efeito ──

type GrupoComMembros = { code: string; membros: MembroResiliencia[] };

const acharMembro = (grupos: GrupoComMembros[], id: string) => {
    for (const g of grupos) {
        const m = g.membros.find(x => x.id === id);
        if (m) return { grupo: g, membro: m };
    }
    return null;
};

export interface AvaliacaoDeMudanca extends SugestaoDeGrupo {
    /** Algum dos dois grupos passa a cobrir menos vagas com todos presentes. */
    perdeCobertura: boolean;
}

/**
 * Efeito de passar `idA` para `grupoDestino` — em troca com `idB` (que precisa
 * estar no grupo de destino) ou sem troca. Diferente das sugestões, devolve o
 * resultado mesmo quando piora: numa simulação escolhida à mão, "piora" também
 * é resposta. `null` se a pessoa não está no Draft ou o destino é o mesmo grupo.
 */
export const avaliarMudancaDeGrupo = (
    postos: PostoResiliencia[],
    grupos: GrupoComMembros[],
    idA: string,
    grupoDestino: string,
    idB?: string
): AvaliacaoDeMudanca | null => {
    const origem = acharMembro(grupos, idA);
    const gb = grupos.find(g => g.code === grupoDestino);
    if (!origem || !gb || origem.grupo.code === gb.code) return null;
    const b = idB ? gb.membros.find(m => m.id === idB) : undefined;
    if (idB && !b) return null;
    const ga = origem.grupo;
    const a = origem.membro;

    const antesA = pontuarGrupo(postos, ga.membros);
    const antesB = pontuarGrupo(postos, gb.membros);
    const depoisA = pontuarGrupo(postos, ga.membros.filter(m => m.id !== a.id).concat(b ? [b] : []));
    const depoisB = pontuarGrupo(postos, gb.membros.filter(m => !b || m.id !== b.id).concat([a]));
    return {
        tipo: b ? 'troca' : 'mudanca',
        pessoaA: { id: a.id, nome: a.nome },
        pessoaB: b ? { id: b.id, nome: b.nome } : undefined,
        grupoA: ga.code,
        grupoB: gb.code,
        antes: { [ga.code]: antesA, [gb.code]: antesB },
        depois: { [ga.code]: depoisA, [gb.code]: depoisB },
        ganho: somaDoGrupo(depoisA) + somaDoGrupo(depoisB) - somaDoGrupo(antesA) - somaDoGrupo(antesB),
        perdeCobertura: depoisA.cobertas < antesA.cobertas || depoisB.cobertas < antesB.cobertas,
    };
};

/**
 * Efeito de `id` aprender `stationId`. Devolve mesmo com ganho zero (o usuário
 * quer saber). `null` se a pessoa não está no Draft ou já sabe o posto.
 */
export const avaliarTreinamento = (
    postos: PostoResiliencia[],
    grupos: GrupoComMembros[],
    id: string,
    stationId: string
): SugestaoDeTreinamento | null => {
    const achado = acharMembro(grupos, id);
    const posto = postos.find(p => p.stationId === stationId);
    if (!achado || !posto || achado.membro.sabe.has(stationId)) return null;
    const { grupo, membro } = achado;
    const treinado: MembroResiliencia = { ...membro, sabe: new Set([...membro.sabe, stationId]) };
    const antes = pontuarGrupo(postos, grupo.membros);
    const depois = pontuarGrupo(postos, grupo.membros.map(m => (m.id === id ? treinado : m)));
    return {
        grupo: grupo.code,
        pessoa: { id: membro.id, nome: membro.nome },
        posto: { stationId, stationName: posto.stationName },
        antes,
        depois,
        ganho: somaDoGrupo(depois) - somaDoGrupo(antes),
    };
};

// ── Impacto de uma pessoa: entrar num grupo, ou sair dele para o ADM ──

const geralDoGrupo = (p: PontuacaoGrupo) => (p.pct1 + p.pct2) / 2;

export interface ImpactoNoGrupo {
    grupo: string;
    antes: PontuacaoGrupo;
    depois: PontuacaoGrupo;
    /**
     * Variação, em pontos percentuais, da média dos grupos — os três números
     * do cabeçalho ("1 falta", "2 faltas", "Geral"). É a variação do grupo
     * dividida pelo número de grupos, porque a média é simples.
     */
    noGeral: { falta1: number; falta2: number; geral: number };
    /** Vagas cobertas com todos presentes: depois − antes. */
    vagasCobertas: number;
}

const impacto = (grupo: string, antes: PontuacaoGrupo, depois: PontuacaoGrupo, totalGrupos: number): ImpactoNoGrupo => {
    const n = Math.max(totalGrupos, 1);
    return {
        grupo,
        antes,
        depois,
        noGeral: {
            falta1: (depois.pct1 - antes.pct1) / n,
            falta2: (depois.pct2 - antes.pct2) / n,
            geral: (geralDoGrupo(depois) - geralDoGrupo(antes)) / n,
        },
        vagasCobertas: depois.cobertas - antes.cobertas,
    };
};

/**
 * Efeito de `candidato` entrar em cada grupo (como mais um do grupo — célula ou
 * Extra dá no mesmo para a força, que remaneja todo mundo). Um resultado por
 * grupo, na ordem recebida.
 */
export const impactoDeEntrada = (
    postos: PostoResiliencia[],
    grupos: GrupoComMembros[],
    candidato: MembroResiliencia
): ImpactoNoGrupo[] =>
    grupos.map(g => {
        const sem = g.membros.filter(m => m.id !== candidato.id);
        return impacto(g.code, pontuarGrupo(postos, sem), pontuarGrupo(postos, [...sem, candidato]), grupos.length);
    });

export interface CandidatoAoAdm extends ImpactoNoGrupo {
    pessoa: { id: string; nome: string };
    /** O grupo passa a cobrir menos vagas com todos presentes. */
    perdeCobertura: boolean;
}

/**
 * Quem pode sair do grupo para o ADM custando menos à força de recomposição.
 * Ordem: primeiro quem não deixa vaga descoberta com o grupo completo; depois
 * o menor custo no Geral do Draft; no empate, o grupo que fica mais forte.
 */
export const candidatosAoAdm = (postos: PostoResiliencia[], grupos: GrupoComMembros[]): CandidatoAoAdm[] => {
    const lista: CandidatoAoAdm[] = [];
    grupos.forEach(g => {
        if (g.membros.length === 0) return;
        const antes = pontuarGrupo(postos, g.membros);
        g.membros.forEach(m => {
            const depois = pontuarGrupo(postos, g.membros.filter(x => x.id !== m.id));
            const i = impacto(g.code, antes, depois, grupos.length);
            lista.push({ ...i, pessoa: { id: m.id, nome: m.nome }, perdeCobertura: i.vagasCobertas < 0 });
        });
    });
    return lista.sort((a, b) =>
        Number(a.perdeCobertura) - Number(b.perdeCobertura)
        || b.noGeral.geral - a.noGeral.geral
        || geralDoGrupo(b.depois) - geralDoGrupo(a.depois)
        || a.pessoa.nome.localeCompare(b.pessoa.nome)
    );
};
