import { describe, it, expect } from 'vitest';
import { getAppPasswordError, isCorporateEmail } from './authValidation';

describe('getAppPasswordError', () => {
    it('aceita senha alfanumérica dentro do limite', () => {
        expect(getAppPasswordError('senha12')).toBeNull();
    });

    it('aceita símbolos — o bloqueio a caractere especial derrubava o cadastro', () => {
        expect(getAppPasswordError('Senh@12')).toBeNull();
        expect(getAppPasswordError('a#b$c%d')).toBeNull();
        expect(getAppPasswordError('!@#$%^&*'.slice(0, 8))).toBeNull();
    });

    it('aceita acentos e outros caracteres não-ASCII', () => {
        expect(getAppPasswordError('sençã12')).toBeNull();
    });

    it('recusa senha com menos de 6 caracteres', () => {
        expect(getAppPasswordError('abc12')).toMatch(/pelo menos 6/);
    });

    it('recusa senha com mais de 8 caracteres em vez de truncar', () => {
        expect(getAppPasswordError('Senha@2024')).toMatch(/no máximo 8/);
    });

    it('recusa espaço no início ou no fim, que é invisível no campo', () => {
        expect(getAppPasswordError(' senha1')).toMatch(/espaço/);
        expect(getAppPasswordError('senha1 ')).toMatch(/espaço/);
    });

    it('aceita espaço no meio da senha', () => {
        expect(getAppPasswordError('sen ha1')).toBeNull();
    });

    it('trata senha vazia ou ausente como curta demais', () => {
        expect(getAppPasswordError('')).toMatch(/pelo menos 6/);
        expect(getAppPasswordError(undefined as unknown as string)).toMatch(/pelo menos 6/);
    });
});

describe('isCorporateEmail', () => {
    it('bloqueia domínio corporativo, em qualquer caixa', () => {
        expect(isCorporateEmail('fulano@petrobras.com.br')).toBe(true);
        expect(isCorporateEmail('fulano@PETROBRAS.com.br')).toBe(true);
    });

    it('libera e-mail pessoal', () => {
        expect(isCorporateEmail('fulano@gmail.com')).toBe(false);
    });

    it('não confunde o nome no local-part com o domínio', () => {
        expect(isCorporateEmail('petrobras@gmail.com')).toBe(false);
    });
});
