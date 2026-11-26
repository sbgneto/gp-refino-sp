/**
 * Funções utilitárias para manipulação segura de JSON.
 * Centraliza parsing de JSON que era duplicado em múltiplos arquivos.
 */

/**
 * Parseia uma string JSON com segurança, retornando um wrapper de objeto em caso de falha.
 * Útil para conteúdo que pode ser JSON ou texto simples (ex: dados do Supabase JSONB).
 */
export const safeParseJSONOrWrap = (str: string | undefined): any => {
    if (!str) return null;
    try {
        return JSON.parse(str);
    } catch {
        return { content: str };
    }
};

/**
 * Parseia details de um registro de forma segura.
 * Aceita string, objeto ou null/undefined e sempre retorna um objeto ou null.
 * Substitui o padrão repetitivo:
 *   try { details = typeof rec.details === 'string' ? JSON.parse(rec.details) : rec.details; } catch (e) { }
 */
export const parseRecordDetails = (details: any): any => {
    if (!details) return null;
    if (typeof details === 'object') return details;
    try {
        let parsed = JSON.parse(details);
        // Tratar strings JSON duplamente codificadas
        if (typeof parsed === 'string') {
            try { parsed = JSON.parse(parsed); } catch { }
        }
        return parsed;
    } catch {
        return null;
    }
};
