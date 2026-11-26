import { useCallback, useState } from 'react';

/**
 * Liga/desliga o selo de nível de proficiência (VB…VP) de TODOS os alocados
 * nos postos da Escala Diária. Preferência de quem olha, não do setor — os
 * outros botões da barra gravam em `general_settings` e valem para o setor
 * inteiro, mas este só existe para quem tem `VIEW_PROFICIENCY_MAP`, então não
 * pode morar ali. `localStorage` com try/catch (pode não existir).
 */
const CHAVE = 'escala.mostrarProficiencia';

const ler = (): boolean => {
    try { return localStorage.getItem(CHAVE) === '1'; } catch { return false; }
};

export function useMostrarProficienciaNaEscala(): [boolean, () => void] {
    const [valor, setValor] = useState<boolean>(ler);

    const alternar = useCallback(() => {
        setValor(atual => {
            const novo = !atual;
            try { localStorage.setItem(CHAVE, novo ? '1' : '0'); } catch { /* sem storage: vale só nesta sessão */ }
            return novo;
        });
    }, []);

    return [valor, alternar];
}
