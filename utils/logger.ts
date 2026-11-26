/**
 * Sistema de logging seguro para produção
 * Remove dados sensíveis e controla exibição baseada no ambiente
 */

type LogLevel = 'info' | 'warn' | 'error' | 'debug';

interface LogMeta {
  operation?: string;
  userId?: string;
  sectorId?: string;
  timestamp?: string;
  [key: string]: any;
}

// Campos que nunca devem aparecer num log. Comparados como SUBSTRING e sem
// diferenciar maiúsculas, para pegar `access_token`, `apiKey`, `refreshToken`
// e afins — não só o nome exato.
const SENSITIVE_FIELDS = ['password', 'senha', 'token', 'secret', 'key', 'credential', 'authorization'];

const isSensitiveField = (name: string): boolean => {
  const lower = name.toLowerCase();
  return SENSITIVE_FIELDS.some(field => lower.includes(field));
};

const MAX_DEPTH = 4;

/**
 * Remove dados sensíveis do objeto de metadados.
 *
 * Percorre objetos e arrays aninhados: a versão anterior só olhava as chaves de
 * primeiro nível, então bastava logar `{ session }` para o token inteiro sair no
 * console. Profundidade limitada e `WeakSet` de visitados porque metadado de log
 * frequentemente carrega estrutura cíclica (erro do Supabase, nó do DOM).
 */
function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[TRUNCATED]';

  const asObject = value as object;
  if (seen.has(asObject)) return '[CIRCULAR]';
  seen.add(asObject);

  if (Array.isArray(value)) {
    return value.map(item => sanitizeValue(item, depth + 1, seen));
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }

  const result: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(value as Record<string, unknown>)) {
    result[name] = isSensitiveField(name) ? '[REDACTED]' : sanitizeValue(item, depth + 1, seen);
  }
  return result;
}

function sanitizeMetadata(meta: LogMeta): LogMeta {
  return sanitizeValue(meta, 0, new WeakSet()) as LogMeta;
}

/**
 * Formatar mensagem sem expor detalhes internos em produção
 */
function formatMessage(message: string, level: LogLevel): string {
  if (import.meta.env.PROD && level === 'error') {
    // Em produção, usar mensagens genéricas para erros
    const genericMessages: Record<string, string> = {
      'Erro ao': 'Operação não pôde ser concluída',
      'Error': 'Erro interno',
      'Failed': 'Operação falhou',
      'Cannot': 'Operação não permitida'
    };
    
    for (const [pattern, replacement] of Object.entries(genericMessages)) {
      if (message.includes(pattern)) {
        return replacement;
      }
    }
  }
  
  return message;
}

export const logger = {
  info: (message: string, meta?: LogMeta) => {
    // Info logs apenas em debug mode
    if (import.meta.env.DEV && import.meta.env.VITE_DEBUG_MODE === 'true') {
      const formattedMessage = formatMessage(message, 'info');
      console.info(`[INFO] ${formattedMessage}`, meta ? sanitizeMetadata(meta) : undefined);
    }
  },

  warn: (message: string, meta?: LogMeta) => {
    const formattedMessage = formatMessage(message, 'warn');
    const sanitizedMeta = meta ? sanitizeMetadata(meta) : undefined;
    
    // Apenas warnings importantes em desenvolvimento
    if (import.meta.env.DEV && !message.includes('desabilitada por segurança')) {
      console.warn(`[WARN] ${formattedMessage}`, sanitizedMeta);
    }
    
    // Em produção, enviar apenas warnings importantes para monitoramento
    if (import.meta.env.PROD) {
      // TODO: Integrar com serviço de monitoramento (ex: Sentry)
      // sendToMonitoringService({ level: 'warn', message: formattedMessage, meta: sanitizedMeta });
    }
  },

  error: (message: string, meta?: LogMeta) => {
    const formattedMessage = formatMessage(message, 'error');
    const sanitizedMeta = meta ? sanitizeMetadata(meta) : undefined;
    
    if (import.meta.env.DEV) {
      console.error(`[ERROR] ${formattedMessage}`, sanitizedMeta);
    }
    
    // Em produção, sempre reportar erros para monitoramento
    if (import.meta.env.PROD) {
      // TODO: Integrar com serviço de monitoramento
      // sendToMonitoringService({ level: 'error', message: formattedMessage, meta: sanitizedMeta });
    }
  },

  debug: (message: string, meta?: LogMeta) => {
    // Debug logs apenas em desenvolvimento
    if (import.meta.env.DEV) {
      console.debug(`[DEBUG] ${message}`, meta ? sanitizeMetadata(meta) : undefined);
    }
  }
};
