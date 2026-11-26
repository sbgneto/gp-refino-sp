/**
 * O cliente do Supabase NÃO lança em erro de banco: RLS, gate de versão
 * (`PT426`), timeout e violação voltam como `{ error }`. Um `await
 * supabase.from(...).delete()` cujo resultado ninguém lê passa a falha calada —
 * a tela segue como se tivesse dado certo e o recarregamento seguinte desmente.
 *
 * `exigirOk` transforma esse `{ error }` em exceção, com o contexto do que se
 * tentava fazer, para o fluxo parar ali e quem trata a falha (um ponto por
 * fluxo) avisar a pessoa.
 */

export class GravacaoFalhou extends Error {
    readonly code?: string;
    readonly contexto: string;

    constructor(contexto: string, erro: { code?: string; message?: string }) {
        super(`${contexto}: ${erro.message || erro.code || 'erro desconhecido'}`);
        this.name = 'GravacaoFalhou';
        this.code = erro.code;
        this.contexto = contexto;
    }
}

type ComErro = { error: { code?: string; message?: string } | null };

export async function exigirOk<R extends ComErro>(operacao: PromiseLike<R>, contexto: string): Promise<R> {
    const resultado = await operacao;
    if (resultado.error) throw new GravacaoFalhou(contexto, resultado.error);
    return resultado;
}

/** Mensagem para a pessoa: o que não deu certo, e que nada foi salvo pela metade. */
export const mensagemDeFalha = (erro: unknown, acao = 'salvar'): string =>
    erro instanceof GravacaoFalhou
        ? `Não foi possível ${acao}: falhou ao ${erro.contexto}. Nada foi gravado depois disso — tente de novo.`
        : `Não foi possível ${acao}. Tente de novo.`;
