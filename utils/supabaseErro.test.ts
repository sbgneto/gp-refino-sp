import { describe, it, expect } from 'vitest';
import { exigirOk, GravacaoFalhou, mensagemDeFalha } from './supabaseErro';

describe('exigirOk', () => {
    it('devolve o resultado quando não há erro', async () => {
        const r = await exigirOk(Promise.resolve({ data: [1], error: null }), 'remover alocações');
        expect(r.data).toEqual([1]);
    });

    it('lança GravacaoFalhou com o contexto e o código quando o banco devolve erro', async () => {
        const op = Promise.resolve({ data: null, error: { code: '42501', message: 'permission denied' } });
        await expect(exigirOk(op, 'remover alocações futuras')).rejects.toMatchObject({
            name: 'GravacaoFalhou',
            code: '42501',
            contexto: 'remover alocações futuras',
        });
    });

    it('a mensagem diz o que falhou', () => {
        const e = new GravacaoFalhou('remover alocações futuras', { code: 'PT426' });
        expect(mensagemDeFalha(e)).toContain('remover alocações futuras');
        expect(mensagemDeFalha(new Error('x'))).toBe('Não foi possível salvar. Tente de novo.');
    });
});
