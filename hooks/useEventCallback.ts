import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * Retorna uma referência de função permanentemente estável que sempre invoca a
 * versão mais recente de `fn`.
 *
 * Serve para passar handlers a componentes envolvidos em `React.memo` sem
 * quebrar a comparação de props: `useCallback` com lista de dependências
 * mudaria de identidade sempre que uma dependência mudasse, e handlers grandes
 * (como os do App) têm dezenas delas — omitir uma causa stale closure.
 *
 * Use apenas em handlers de evento. Não chame o retorno durante a renderização:
 * `ref.current` só é atualizado após o commit, então uma chamada em tempo de
 * render enxergaria a closure do render anterior.
 */
export function useEventCallback<TArgs extends any[], TResult>(
    fn: (...args: TArgs) => TResult
): (...args: TArgs) => TResult {
    const ref = useRef(fn);

    useLayoutEffect(() => {
        ref.current = fn;
    });

    return useCallback((...args: TArgs) => ref.current(...args), []);
}

export default useEventCallback;
