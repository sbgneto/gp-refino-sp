import { describe, it, expect } from 'vitest';
import { appHabilitado, comAppAlternado, DEFAULT_ENABLED_APPS, SECTOR_APPS } from './sectorApps';

describe('appHabilitado', () => {
    it('sem enabled_apps usa o padrão', () => {
        expect(appHabilitado(undefined, 'GP')).toBe(true);
        expect(appHabilitado(null, 'CHECKLIST')).toBe(true);
        expect(appHabilitado(undefined, 'AMOSTRAS')).toBe(false);
    });

    it('chave ausente: cai no "ligado quando ausente" do catálogo', () => {
        // Linha gravada sem todas as chaves (caso real do CCF).
        const ccf = { GP: true, AMOSTRAS: true, CHECKLIST: false } as never;
        expect(appHabilitado(ccf, 'GP')).toBe(true);
        expect(appHabilitado(ccf, 'CHECKLIST')).toBe(false);
        expect(appHabilitado(ccf, 'AMOSTRAS')).toBe(true);
        expect(appHabilitado({ GP: true } as never, 'CHECKLIST')).toBe(true);

        expect(appHabilitado({ GP: true } as never, 'AMOSTRAS')).toBe(true);
    });

    it('valor gravado vale verbatim', () => {
        expect(appHabilitado({ ...DEFAULT_ENABLED_APPS, GP: false }, 'GP')).toBe(false);
        expect(appHabilitado({ ...DEFAULT_ENABLED_APPS, AMOSTRAS: true }, 'AMOSTRAS')).toBe(true);
    });
});

describe('comAppAlternado', () => {
    it('grava todas as chaves do catálogo e não muda as outras', () => {
        const antes = { GP: true, CHECKLIST: true, LEGADO: false } as never;
        const depois = comAppAlternado(antes, 'AMOSTRAS', true);
        expect(depois).toEqual({ GP: true, CHECKLIST: true, AMOSTRAS: true, LEGADO: false });
        for (const app of SECTOR_APPS) {
            if (app.key !== 'AMOSTRAS') expect(appHabilitado(depois, app.key)).toBe(appHabilitado(antes, app.key));
        }
    });

    it('preserva chave fora do catálogo', () => {
        const depois = comAppAlternado({ GP: true, CAMPANHA: true } as never, 'GP', false);
        expect((depois as Record<string, unknown>).CAMPANHA).toBe(true);
        expect(depois.GP).toBe(false);
    });
});
