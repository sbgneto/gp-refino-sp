import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import VagasReforcoPostos from './VagasReforcoPostos';

const POSTOS = [
    { id: 'sup', name: 'SUPERVISOR' },
    { id: 'p01', name: 'PAINEL U-01' },
    { id: 'a50', name: 'ÁREA U-50' },
];

/**
 * Tooltip da linha "Vagas Reforço": o posto vago não é o único que o reforço
 * pode ocupar — a readequação do grupo libera outros. A lista só existe durante
 * o hover (há uma célula por turno visível, centenas no modo de 90 dias).
 */
describe('VagasReforcoPostos', () => {
    const vaga = [
        { stationId: 'a50', isDirect: true },
        { stationId: 'p01', isDirect: false },
    ];

    it('só monta o tooltip durante o hover', () => {
        const { container } = render(<VagasReforcoPostos stations={POSTOS} usefulSkills={vaga} hasVacancies />);
        expect(screen.queryByRole('tooltip')).toBeNull();

        fireEvent.mouseEnter(container.firstElementChild!);
        expect(screen.getByRole('tooltip')).toBeTruthy();
        expect(screen.getByText(/readequação do grupo/)).toBeTruthy();

        fireEvent.mouseLeave(container.firstElementChild!);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('separa o posto vago dos que entram pela readequação', () => {
        const { container } = render(<VagasReforcoPostos stations={POSTOS} usefulSkills={vaga} hasVacancies />);
        fireEvent.mouseEnter(container.firstElementChild!);

        const linha = (nome: string) => screen.getByText(nome).closest('li')!;
        expect(linha('ÁREA U-50').textContent).toContain('posto vago');
        expect(linha('PAINEL U-01').textContent).toContain('pode cobrir');
        expect(linha('SUPERVISOR').textContent).not.toMatch(/posto vago|pode cobrir/);
    });

    it('sem vaga não há tooltip: o quadradinho segue com o nome no title', () => {
        const { container } = render(<VagasReforcoPostos stations={POSTOS} usefulSkills={vaga} hasVacancies={false} />);
        fireEvent.mouseEnter(container.firstElementChild!);
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(container.querySelector('[title="PAINEL U-01"]')).toBeTruthy();
    });
});
