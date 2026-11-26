import { describe, expect, it } from 'vitest';
import { STATEMENT_TIMEOUT, upsertEmLotes } from './upsertEmLotes';

const linhas = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('upsertEmLotes', () => {
  it('grava em lotes do tamanho pedido', async () => {
    const lotes: number[][] = [];
    await upsertEmLotes(linhas(1200), async lote => {
      lotes.push(lote);
      return { error: null };
    });
    expect(lotes.map(l => l.length)).toEqual([500, 500, 200]);
  });

  it('parte ao meio o lote que estoura o statement_timeout e grava tudo', async () => {
    const gravadas: number[] = [];
    let falhou = false;
    await upsertEmLotes(linhas(1000), async lote => {
      if (!falhou && lote.length === 500 && lote[0] === 500) {
        falhou = true;
        return { error: { code: STATEMENT_TIMEOUT } };
      }
      gravadas.push(...lote);
      return { error: null };
    });
    expect(gravadas).toEqual(linhas(1000));
  });

  it('não repete erro que não é timeout', async () => {
    let chamadas = 0;
    await expect(
      upsertEmLotes(linhas(1000), async () => {
        chamadas++;
        return { error: { code: '42501' } };
      }),
    ).rejects.toEqual({ code: '42501' });
    expect(chamadas).toBe(1);
  });

  it('desiste quando o lote já está pequeno e segue estourando', async () => {
    let chamadas = 0;
    await expect(
      upsertEmLotes(linhas(100), async () => {
        chamadas++;
        return { error: { code: STATEMENT_TIMEOUT } };
      }),
    ).rejects.toEqual({ code: STATEMENT_TIMEOUT });
    // 100 → 50 + 50; o primeiro 50 já não parte e o erro sobe.
    expect(chamadas).toBe(2);
  });

  describe('tentativas (robustBatchUpsert do App.tsx)', () => {
    const semEspera = async () => {};

    it('erro transitório que passa na 2ª tentativa grava tudo', async () => {
      const gravadas: number[] = [];
      let falhou = false;
      await upsertEmLotes(linhas(600), async lote => {
        if (!falhou && lote[0] === 500) {
          falhou = true;
          return { error: { code: 'ECONNRESET' } };
        }
        gravadas.push(...lote);
        return { error: null };
      }, 500, { tentativas: 3, esperar: semEspera });
      expect(gravadas).toEqual(linhas(600));
    });

    it('erro que persiste SOBE — não é engolido — depois das tentativas', async () => {
      let chamadas = 0;
      const progresso: number[] = [];
      await expect(
        upsertEmLotes(linhas(700), async lote => {
          chamadas++;
          return lote[0] === 500 ? { error: { code: '503' } } : { error: null };
        }, 500, { tentativas: 3, esperar: semEspera, aoGravar: (_l, total) => { progresso.push(total); } }),
      ).rejects.toEqual({ code: '503' });
      // 1 do primeiro lote + 3 do segundo; e o progresso diz quanto ficou gravado.
      expect(chamadas).toBe(4);
      expect(progresso).toEqual([500]);
    });

    it.each(['42501', 'PT426', '23505'])('erro definitivo %s não é repetido', async code => {
      let chamadas = 0;
      await expect(
        upsertEmLotes(linhas(10), async () => {
          chamadas++;
          return { error: { code } };
        }, 500, { tentativas: 3, esperar: semEspera }),
      ).rejects.toEqual({ code });
      expect(chamadas).toBe(1);
    });

    it('sem `tentativas`, o padrão é não repetir (hooks SAP)', async () => {
      let chamadas = 0;
      await expect(
        upsertEmLotes(linhas(10), async () => {
          chamadas++;
          return { error: { code: 'ECONNRESET' } };
        }),
      ).rejects.toEqual({ code: 'ECONNRESET' });
      expect(chamadas).toBe(1);
    });

    it('espera cresce a cada tentativa', async () => {
      const esperas: number[] = [];
      await expect(
        upsertEmLotes(linhas(10), async () => ({ error: { code: '500' } }), 500,
          { tentativas: 3, esperar: async t => { esperas.push(t); } }),
      ).rejects.toEqual({ code: '500' });
      expect(esperas).toEqual([1, 2]);
    });
  });
});
