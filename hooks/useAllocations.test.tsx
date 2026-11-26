import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * A janela da escala passa de 1000 linhas no setor grande (DC: ~1250 no passado
 * e ~1250 no futuro), e o PostgREST corta cada resposta em 1000 SEM erro — o
 * `.limit(2000)` antigo era ignorado. O corte deixava o último dia carregado pela
 * metade, e 7º dia, interstício e alocação automática liam turnos vazios.
 *
 * O banco falso aqui reproduz o teto: devolve no máximo 1000 linhas por chamada,
 * por mais que se peça.
 */

const TETO = 1000;
const ANCORA = '2026-10-06';

type Linha = { id: string; date: string; sector_id: string; shift_name: string; station_id: string; employee_id: string; status: string; position: number };

const linhas: Linha[] = [];
const chamadas: { de: number; ate: number }[] = [];

/** Construtor de consulta mínimo: guarda os filtros de data e aplica `.range` com o teto. */
const consulta = () => {
    const filtros: ((l: Linha) => boolean)[] = [];
    const q: any = {
        select: () => q,
        eq: () => q,
        gte: (_c: string, v: string) => { filtros.push(l => l.date >= v); return q; },
        lt: (_c: string, v: string) => { filtros.push(l => l.date < v); return q; },
        lte: (_c: string, v: string) => { filtros.push(l => l.date <= v); return q; },
        order: () => q,
        limit: () => q,
        range: (de: number, ate: number) => {
            chamadas.push({ de, ate });
            const todas = linhas
                .filter(l => filtros.every(f => f(l)))
                .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
            const fim = Math.min(ate + 1, de + TETO);
            return Promise.resolve({ data: todas.slice(de, fim), error: null });
        },
        // Sem `.range`, o antigo `.limit(2000)` também batia no teto.
        then: (ok: any, erro: any) => Promise.resolve({ data: linhas.filter(l => filtros.every(f => f(l))).slice(0, TETO), error: null }).then(ok, erro),
    };
    return q;
};

vi.mock('../supabase', () => ({ supabase: { from: () => consulta() } }));
vi.mock('../services/StopService', () => ({ stopService: { fetchAllocationsBySectorInRange: async () => [] } }));

import { useAllocations } from './useAllocations';

const diaMais = (n: number) => {
    const d = new Date(ANCORA + 'T12:00:00');
    d.setDate(d.getDate() + n);
    return d.toISOString().slice(0, 10);
};

beforeEach(() => {
    linhas.length = 0;
    chamadas.length = 0;
    // 27 alocações por dia na janela ±45 dias — o volume do DC.
    for (let dia = -45; dia <= 45; dia++) {
        for (let i = 0; i < 27; i++) {
            linhas.push({
                id: `${diaMais(dia)}-${String(i).padStart(2, '0')}`,
                date: diaMais(dia), sector_id: 's1', shift_name: i % 2 ? 'DIA' : 'NOITE',
                station_id: 'p1', employee_id: `e${i}`, status: 'NORMAL', position: 0,
            });
        }
    }
});

describe('useAllocations', () => {
    it('traz a janela inteira, mesmo acima do teto de 1000 linhas por resposta', async () => {
        const wrapper = ({ children }: { children: React.ReactNode }) => (
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
        );
        const { result } = renderHook(() => useAllocations('s1', new Date(ANCORA + 'T00:00:00')), { wrapper });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));

        const daily = result.current.data!.daily;
        expect(daily).toHaveLength(linhas.length);
        // Nenhum dia pela metade: os dois extremos da janela vêm completos.
        expect(daily.filter(a => a.date === diaMais(-45))).toHaveLength(27);
        expect(daily.filter(a => a.date === diaMais(45))).toHaveLength(27);
        // E foi preciso mais de uma página de cada lado.
        expect(chamadas.length).toBeGreaterThan(2);
    });
});
