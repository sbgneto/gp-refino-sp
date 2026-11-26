import { useCallback, useEffect, useState } from 'react';

/**
 * "Todas as oportunidades" × "só as vagas obrigatórias" — as obrigatórias são
 * as que sobram tirando as que fecham por dentro do turno
 * (`ReinforcementNeed.vagasInternas`: cancelando treinamento ou tirando do
 * Extras). A escolha é uma só para a barra da Escala Diária e para a Lista de
 * Reforços: mudar numa tela vale na outra. Preferência do navegador, não do
 * setor — por isso `localStorage`, com try/catch (pode não existir).
 */
const CHAVE = 'escala.reforcos.soObrigatorias';
const EVENTO = 'gp-refino:so-vagas-obrigatorias';

const ler = (): boolean => {
    try { return localStorage.getItem(CHAVE) === '1'; } catch { return false; }
};

export function useSoVagasObrigatorias(): [boolean, () => void] {
    const [valor, setValor] = useState<boolean>(ler);

    // As duas telas podem estar montadas ao mesmo tempo: o evento as mantém iguais.
    useEffect(() => {
        const sincronizar = () => setValor(ler());
        window.addEventListener(EVENTO, sincronizar);
        return () => window.removeEventListener(EVENTO, sincronizar);
    }, []);

    const alternar = useCallback(() => {
        const novo = !ler();
        try { localStorage.setItem(CHAVE, novo ? '1' : '0'); } catch { /* sem storage: vale só nesta tela */ }
        setValor(novo);
        window.dispatchEvent(new Event(EVENTO));
    }, []);

    return [valor, alternar];
}
