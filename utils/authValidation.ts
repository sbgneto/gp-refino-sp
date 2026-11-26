/**
 * Regras de autenticação da plataforma (LoginView / ResetPasswordView / handleRegister).
 *
 * Senha: de 6 a 8 caracteres. O teto de 8 evita o reuso da senha da intranet
 * corporativa (que tem 10+ caracteres); o piso de 6 é o mínimo do Supabase Auth.
 * Símbolos SÃO permitidos — o único caractere recusado é o espaço no início ou
 * no fim, que é invisível no campo e faria a senha gravada diferir da que a
 * pessoa acha que digitou.
 *
 * Estas regras valem só para CRIAR/REDEFINIR senha. O login não valida formato:
 * manda a senha como veio para o Supabase, para não barrar contas antigas.
 *
 * Cadastro: e-mails corporativos (qualquer domínio contendo "petrobras") não são
 * permitidos — a plataforma é para contas pessoais.
 */

export const APP_PASSWORD_MIN_LENGTH = 6;
export const APP_PASSWORD_MAX_LENGTH = 8;

/** Texto de apoio exibido abaixo dos campos de senha. */
export const PASSWORD_HINT =
    `De ${APP_PASSWORD_MIN_LENGTH} a ${APP_PASSWORD_MAX_LENGTH} caracteres. Símbolos são permitidos.`;

const PASSWORD_TOO_SHORT_MSG =
    `A senha deve ter pelo menos ${APP_PASSWORD_MIN_LENGTH} caracteres.`;

const PASSWORD_TOO_LONG_MSG =
    `A senha deve ter no máximo ${APP_PASSWORD_MAX_LENGTH} caracteres.`;

const PASSWORD_EDGE_SPACE_MSG =
    'A senha não pode começar nem terminar com espaço.';

/**
 * Mensagem específica do problema da senha, ou `null` quando ela é válida.
 * Devolver o motivo exato evita a tela de erro genérica que não diz o que corrigir.
 */
export const getAppPasswordError = (pw: string): string | null => {
    const value = pw || '';
    if (value.length < APP_PASSWORD_MIN_LENGTH) return PASSWORD_TOO_SHORT_MSG;
    if (value.length > APP_PASSWORD_MAX_LENGTH) return PASSWORD_TOO_LONG_MSG;
    if (value.trim() !== value) return PASSWORD_EDGE_SPACE_MSG;
    return null;
};

/** True quando o domínio do e-mail (parte após o "@") contém "petrobras". */
export const isCorporateEmail = (email: string): boolean => {
    const domain = (email || '').split('@')[1] || '';
    return /petrobras/i.test(domain);
};

export const CORPORATE_EMAIL_MSG =
    'Cadastro com e-mail corporativo (Petrobras) não é permitido. Use um e-mail pessoal.';
