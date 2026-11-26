/**
 * Utilitários para montar HTML fora do React.
 *
 * As telas de impressão (`ChecklistView`, `KnowledgeMatrixTab`,
 * `MobileInspectionView`) montam uma string de HTML e escrevem com
 * `document.write` numa janela aberta por `window.open('', '_blank')` — que é
 * **mesma origem**. Sem escape, um campo do banco (descrição de ativo, nome de
 * empregado) vira script rodando na origem do app, com acesso ao `localStorage`
 * onde o Supabase guarda a sessão. Todo valor vindo do banco tem que passar por
 * `escapeHtml` antes de entrar no template.
 */

/** Escapa os cinco caracteres que quebram um contexto de texto ou de atributo HTML. */
export const escapeHtml = (value: unknown): string =>
    String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

/**
 * Aceita uma URL de imagem só se ela for `data:image/...` ou apontar para a
 * própria origem. Serve para `src` montado por concatenação de string, onde um
 * `javascript:` ou um host externo passariam batido.
 */
export const safeImageSrc = (src: string | null | undefined): string => {
    if (!src) return '';
    if (/^data:image\//i.test(src)) return escapeHtml(src);
    try {
        const url = new URL(src, window.location.origin);
        if (url.origin !== window.location.origin) return '';
        return escapeHtml(url.href);
    } catch {
        return '';
    }
};
