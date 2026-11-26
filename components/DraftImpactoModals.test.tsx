import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CandidatosAoAdmModal, ImpactoDoDisponivelModal, formatarDelta } from './DraftImpactoModals';
import type { CandidatoAoAdm, ImpactoNoGrupo } from '../utils/groupResilience';

const p = (pct1: number, pct2: number, cobertas = 2) => ({ pct1, pct2, cobertas });
const groups = [{ code: 'G1', hex: '#22c55e' }, { code: 'G2', hex: '#06b6d4' }];

describe('formatarDelta', () => {
    it('usa vírgula, sinal e uma casa', () => {
        expect(formatarDelta(4.24)).toBe('+4,2 pp');
        expect(formatarDelta(-10)).toBe('−10,0 pp');
        expect(formatarDelta(0.01)).toBe('0 pp');
    });
});

describe('ImpactoDoDisponivelModal', () => {
    it('mostra o antes → depois por grupo e põe como Extra do grupo escolhido', () => {
        const impactos: ImpactoNoGrupo[] = [
            { grupo: 'G1', antes: p(50, 20), depois: p(100, 60, 3), noGeral: { falta1: 25, falta2: 20, geral: 22.5 }, vagasCobertas: 1 },
            { grupo: 'G2', antes: p(100, 80), depois: p(100, 80), noGeral: { falta1: 0, falta2: 0, geral: 0 }, vagasCobertas: 0 },
        ];
        const onAdicionarExtra = vi.fn();
        const onToggleTreinamento = vi.fn();
        const conhecimentos = [
            { stationId: 'A', posto: 'PAINEL U-01', nivel: 'VS', treinamento: false },
            { stationId: 'B', posto: 'ÁREA U-50', treinamento: true },
        ];
        render(<ImpactoDoDisponivelModal nome="ADRIANO" grupoProprio="G2" impactos={impactos} groups={groups} conhecimentos={conhecimentos} comTreinamento={false} onToggleTreinamento={onToggleTreinamento} onAdicionarExtra={onAdicionarExtra} onFechar={() => {}} />);
        expect(screen.getByText('Conhecimentos (1)')).toBeTruthy();
        expect(screen.getByText('PAINEL U-01')).toBeTruthy();
        expect(screen.getByText('ÁREA U-50')).toBeTruthy();
        fireEvent.click(screen.getByRole('switch', { name: 'Considerar treinamento' }));
        expect(onToggleTreinamento).toHaveBeenCalled();
        expect(screen.getByText('+22,5 pp')).toBeTruthy();
        expect(screen.getByText('+1 vaga coberta')).toBeTruthy();
        fireEvent.click(screen.getByText('Extra G1'));
        expect(onAdicionarExtra).toHaveBeenCalledWith('G1');
    });
});

it('mostra de onde a pessoa vem quando não é Disponível', () => {
    render(<ImpactoDoDisponivelModal nome="BRITO" origem="ADM" grupoProprio="G2" impactos={[]} groups={groups} conhecimentos={[]} comTreinamento={false} onToggleTreinamento={() => {}} onAdicionarExtra={() => {}} onFechar={() => {}} />);
    expect(screen.getByText('hoje: ADM')).toBeTruthy();
});

it('desliga a chave quando não há treinamento em andamento', () => {
    render(<ImpactoDoDisponivelModal nome="X" grupoProprio="G1" impactos={[]} groups={groups} conhecimentos={[]} comTreinamento={false} onToggleTreinamento={() => {}} onAdicionarExtra={() => {}} onFechar={() => {}} />);
    expect((screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('nenhum posto do setor')).toBeTruthy();
});

describe('CandidatosAoAdmModal', () => {
    const c = (id: string, grupo: string, perde = false): CandidatoAoAdm => ({
        grupo, pessoa: { id, nome: id }, antes: p(80, 60), depois: p(80, 50), noGeral: { falta1: 0, falta2: -2, geral: -1 },
        vagasCobertas: perde ? -1 : 0, perdeCobertura: perde,
    });

    it('filtra por grupo, avisa vaga descoberta e move para o ADM', () => {
        const onMover = vi.fn();
        render(<CandidatosAoAdmModal lista={[c('ANA', 'G1'), c('BIA', 'G2', true)]} groups={groups} onMoverParaAdm={onMover} onFechar={() => {}} />);
        expect(screen.getByText(/1 vaga sem cobertura/)).toBeTruthy();
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'G1' } });
        expect(screen.queryByText('BIA')).toBeNull();
        fireEvent.click(screen.getByTitle(/Tira ANA do G1/));
        expect(onMover).toHaveBeenCalledWith(expect.objectContaining({ pessoa: { id: 'ANA', nome: 'ANA' } }));
    });
});
