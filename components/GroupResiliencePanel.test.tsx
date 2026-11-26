import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import GroupResiliencePanel, { mediaDosGrupos, RosquinhaDeForca } from './GroupResiliencePanel';
import { analisarResilienciaDoGrupo, sugerirMudancasDeGrupo, sugerirPromocoesVS, sugerirTreinamentos } from '../utils/groupResilience';

const postos = [
    { stationId: 'A', stationName: 'PAINEL', vagas: 1 },
    { stationId: 'B', stationName: 'AREA', vagas: 1 },
];
const membro = (id: string, ...sabe: string[]) => ({ id, nome: id, sabe: new Set(sabe) });

const analises = {
    // Ninguém quebra sozinho; ANA + BIA juntas descobrem o PAINEL
    G1: analisarResilienciaDoGrupo(postos, [membro('ANA', 'A', 'B'), membro('BIA', 'A'), membro('CAIO', 'B'), membro('DIO', 'B')]),
    // Sem reserva: cada falta descobre um posto
    G2: analisarResilienciaDoGrupo(postos, [membro('DANI', 'A'), membro('EDU', 'B')]),
};
const grupos = [{ code: 'G1', hex: '#22c55e' }, { code: 'G2', hex: '#06b6d4' }];

describe('GroupResiliencePanel', () => {
    it('mapa de pares: o quadrado em foco explica o que fica descoberto', () => {
        render(<GroupResiliencePanel groups={grupos} analises={analises} exigirExperiente={false} />);

        expect(screen.getByText('Qualquer falta individual é absorvida.')).toBeTruthy();
        fireEvent.mouseEnter(screen.getByTitle('Sem ANA e BIA'));
        expect(screen.getByText('1 vaga fica sem cobertura')).toBeTruthy();
        expect(screen.getByText('em PAINEL')).toBeTruthy();
        expect(screen.getByText(/é a combinação que pesa/)).toBeTruthy();
        fireEvent.mouseEnter(screen.getByTitle('Sem CAIO e DIO'));
        expect(screen.getByText('O grupo se recompõe.')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: /G2/ }));
        expect(screen.getByText(/Se esta pessoa faltar — G2/)).toBeTruthy();
        fireEvent.click(screen.getAllByText('DANI')[0]);
        expect(screen.getByText('(sozinho)')).toBeTruthy();
    });

    it('a chave da regra do experiente não fica mais no painel (mora na barra superior)', () => {
        render(<GroupResiliencePanel groups={grupos} analises={analises} exigirExperiente={false} />);
        expect(screen.queryByRole('switch')).toBeNull();
    });

    it('sugestões: lista com antes/depois, aplica e desfaz', () => {
        const p = [{ stationId: 'A', stationName: 'A', vagas: 1 }, { stationId: 'B', stationName: 'B', vagas: 1 }];
        const [s] = sugerirMudancasDeGrupo(p, [
            { code: 'G1', membros: [membro('A1', 'A'), membro('A2', 'A'), membro('A4', 'A'), membro('B1', 'B')] },
            { code: 'G2', membros: [membro('B2', 'B'), membro('B3', 'B'), membro('B4', 'B'), membro('A3', 'A')] },
        ]);
        const onAplicar = vi.fn();
        const onDesfazer = vi.fn();
        render(
            <GroupResiliencePanel
                groups={grupos}
                analises={analises}
                exigirExperiente={false}
                sugestoes={{ ligadas: true, calculando: false, lista: [s], aplicadas: ['X (G1) ↔ Y (G2)'], onLigar: () => {}, onAplicar, onDesfazer }}
            />
        );
        expect(screen.getByText(`+${Math.round(s.ganho)} pts`)).toBeTruthy();
        expect(screen.getAllByText('100%').length).toBeGreaterThan(0);
        fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
        expect(onAplicar).toHaveBeenCalledWith(s);
        fireEvent.click(screen.getByRole('button', { name: /Desfazer última/ }));
        expect(onDesfazer).toHaveBeenCalledOnce();
    });

    it('média dos grupos: cada grupo pesa igual, geral = média de falta de 1 e de 2', () => {
        const m = mediaDosGrupos(analises)!;
        // G1: 100% / 5 de 6 duplas; G2: 0% / 0%
        expect(m.falta1).toBeCloseTo(50);
        expect(m.falta2).toBeCloseTo((5 / 6 * 100) / 2);
        expect(m.geral).toBeCloseTo((m.falta1 + m.falta2) / 2);
        render(<GroupResiliencePanel groups={grupos} analises={analises} exigirExperiente={false} />);
        expect(screen.getByText('Média dos 2 grupos')).toBeTruthy();
        expect(screen.getByText(`${Math.round(m.geral)}%`)).toBeTruthy();
    });

    it('treinamentos: lista com ganho no grupo e na média geral', () => {
        const p = [{ stationId: 'A', stationName: 'PAINEL', vagas: 1 }, { stationId: 'B', stationName: 'AREA', vagas: 1 }];
        // Só EDU sabe AREA: treinar DANI (ou FABI) em AREA cria a reserva
        const lista = sugerirTreinamentos(p, [{ code: 'G2', membros: [membro('DANI', 'A'), membro('FABI', 'A'), membro('EDU', 'B')] }])
            .map((t, k) => ({ ...t, emTreinamento: k === 0, horas: 100 }));
        expect(lista[0].posto.stationName).toBe('AREA');
        render(
            <GroupResiliencePanel
                groups={grupos}
                analises={analises}
                exigirExperiente={false}
                treinamentos={{ ligadas: true, lista, onLigar: () => {} }}
            />
        );
        expect(screen.getByText('Sugestões de treinamento')).toBeTruthy();
        expect(screen.getByText('já em treinamento')).toBeTruthy();
        // 2 grupos: a média geral sobe ganho / 4
        const primeira = lista[0];
        expect(screen.getAllByText(`+${(primeira.ganho / 4).toFixed(1)}%`).length).toBeGreaterThan(0);
    });

    it('treinamentos: Simular e desfazer a simulação', () => {
        const p = [{ stationId: 'A', stationName: 'PAINEL', vagas: 1 }, { stationId: 'B', stationName: 'AREA', vagas: 1 }];
        const lista = sugerirTreinamentos(p, [{ code: 'G2', membros: [membro('DANI', 'A'), membro('FABI', 'A'), membro('EDU', 'B')] }])
            .map(t => ({ ...t, emTreinamento: false }));
        const onSimular = vi.fn();
        const onRemoverSimulado = vi.fn();
        render(
            <GroupResiliencePanel
                groups={grupos}
                analises={analises}
                exigirExperiente={false}
                treinamentos={{
                    ligadas: true, lista, onLigar: () => {},
                    simulados: [{ employeeId: 'X', stationId: 'B', nome: 'XAVIER', posto: 'AREA' }],
                    onSimular, onRemoverSimulado, onLimparSimulados: () => {},
                }}
            />
        );
        fireEvent.click(screen.getAllByRole('button', { name: 'Simular' })[0]);
        expect(onSimular).toHaveBeenCalledWith(lista[0]);
        expect(screen.getByText(/XAVIER → AREA/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Desfazer simulação de XAVIER em AREA' }));
        expect(onRemoverSimulado).toHaveBeenCalledWith('X', 'B');
    });

    it('proficiência: lista VO → VS com o tempo em VO; sem a regra do experiente, avisa', () => {
        const p = [{ stationId: 'A', stationName: 'PAINEL', vagas: 2, exigeExperiente: true }];
        const m = (id: string, exp: boolean) => ({ id, nome: id, sabe: new Set(['A']), experienteEm: new Set(exp ? ['A'] : []) });
        const lista = sugerirPromocoesVS(p, [{ code: 'G1', membros: [m('VET', true), m('VO1', false), m('VO2', false)] }])
            .map(t => ({ ...t, voDesde: '2023-07-15' }));
        const props = { ligadas: true, lista, onLigar: () => {}, hoje: '2026-09-29' };
        const { unmount } = render(<GroupResiliencePanel groups={grupos} analises={analises} exigirExperiente proficiencia={props} />);
        expect(screen.getByText('Sugestões de proficiência (VO → VS)')).toBeTruthy();
        expect(screen.getByText('3 anos e 2 meses')).toBeTruthy();
        unmount();

        render(<GroupResiliencePanel groups={grupos} analises={analises} exigirExperiente={false} proficiencia={props} />);
        expect(screen.getByText(/Ligue "Exigir experiente"/)).toBeTruthy();
    });

    it('proficiência: Simular e desfazer a passagem a VS', () => {
        const p = [{ stationId: 'A', stationName: 'PAINEL', vagas: 2, exigeExperiente: true }];
        const m = (id: string, exp: boolean) => ({ id, nome: id, sabe: new Set(['A']), experienteEm: new Set(exp ? ['A'] : []) });
        const lista = sugerirPromocoesVS(p, [{ code: 'G1', membros: [m('VET', true), m('VO1', false), m('VO2', false)] }]);
        expect(lista.length).toBeGreaterThan(0);
        const onSimular = vi.fn();
        const onRemoverSimulado = vi.fn();
        render(
            <GroupResiliencePanel
                groups={grupos}
                analises={analises}
                exigirExperiente
                proficiencia={{
                    ligadas: true, lista, onLigar: () => {}, hoje: '2026-09-29',
                    simulados: [{ employeeId: 'Z', stationId: 'A', nome: 'ZECA', posto: 'PAINEL' }],
                    onSimular, onRemoverSimulado,
                }}
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Simular' }));
        expect(onSimular).toHaveBeenCalledWith(lista[0]);
        expect(screen.getByText(/ZECA VS em PAINEL/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Desfazer simulação de ZECA em PAINEL' }));
        expect(onRemoverSimulado).toHaveBeenCalledWith('Z', 'A');
    });

    it('rosquinha do cabeçalho: número no meio, rótulo e cor pela faixa', () => {
        const { container } = render(<RosquinhaDeForca valor={76.4} rotulo="Geral" destaque />);
        expect(screen.getByText('76%')).toBeTruthy();
        expect(screen.getByLabelText('Geral: 76%')).toBeTruthy();
        // 76% = faixa Atenção (âmbar)
        expect(container.querySelectorAll('circle')[1].getAttribute('stroke')).toBe('#f59e0b');
    });

    it('simulação livre: treinamento e permuta lado a lado, cada um com o seu empregado', () => {
        const p = [{ stationId: 'A', stationName: 'PAINEL', vagas: 1 }, { stationId: 'B', stationName: 'AREA', vagas: 1 }];
        const gs = [
            { code: 'G1', membros: [membro('ANA', 'A'), membro('BIA', 'A'), membro('CAIO', 'B')] },
            { code: 'G2', membros: [membro('DANI', 'B'), membro('EDU', 'B'), membro('FABI', 'A')] },
        ];
        const onSimularTreinamento = vi.fn();
        const onAplicarMudanca = vi.fn();
        render(
            <GroupResiliencePanel
                groups={grupos}
                analises={analises}
                exigirExperiente={false}
                simulacaoLivre={{ postos: p, grupos: gs, onSimularTreinamento, onAplicarMudanca }}
            />
        );

        // Treinamento: ANA aprende AREA → G1 ganha reserva para o CAIO
        // Os dois formulários estão na tela ao mesmo tempo, sem alternar
        expect(screen.getByLabelText('Posto do treinamento')).toBeTruthy();
        expect(screen.getByLabelText('Grupo de destino')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Permuta entre grupos' })).toBeNull();

        fireEvent.change(screen.getByLabelText('Empregado do treinamento'), { target: { value: 'ANA' } });
        fireEvent.change(screen.getByLabelText('Posto do treinamento'), { target: { value: 'B' } });
        expect(screen.getByText('AREA', { selector: 'b' })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Simular no Draft' }));
        expect(onSimularTreinamento).toHaveBeenCalledWith(expect.objectContaining({ grupo: 'G1', posto: { stationId: 'B', stationName: 'AREA' } }));

        // Permuta: CAIO (único de AREA no G1) vai para o G2 sem troca → G1 perde cobertura
        fireEvent.change(screen.getByLabelText('Empregado da permuta'), { target: { value: 'CAIO' } });
        // O resultado do treinamento continua na tela ao lado da permuta
        expect(screen.getByRole('button', { name: 'Simular no Draft' })).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Grupo de destino'), { target: { value: 'G2' } });
        expect(screen.getByText(/passa a não cobrir todas as vagas/)).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Trocar com'), { target: { value: 'DANI' } });
        expect(screen.queryByText(/passa a não cobrir todas as vagas/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Aplicar no Draft' }));
        expect(onAplicarMudanca).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'troca', pessoaA: { id: 'CAIO', nome: 'CAIO' }, pessoaB: { id: 'DANI', nome: 'DANI' } }));
    });
});
