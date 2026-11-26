function appendSearchTokens(value: unknown, tokens: string[], seen: Set<unknown>): void {
  if (value == null) return;

  const valueType = typeof value;
  if (valueType === 'string' || valueType === 'number' || valueType === 'boolean') {
    const text = String(value).trim();
    if (text) tokens.push(text);
    return;
  }

  if (value instanceof Date) {
    tokens.push(value.toISOString());
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) appendSearchTokens(item, tokens, seen);
    return;
  }

  if (valueType === 'object') {
    if (seen.has(value)) return;
    seen.add(value);
    for (const nested of Object.values(value as Record<string, unknown>)) {
      appendSearchTokens(nested, tokens, seen);
    }
  }
}

export function createSearchIndex(record: unknown, extraValues: unknown[] = []): string {
  const tokens: string[] = [];
  const seen = new Set<unknown>();

  appendSearchTokens(record, tokens, seen);
  for (const extra of extraValues) appendSearchTokens(extra, tokens, seen);

  return tokens.join(' ').toLowerCase();
}

/**
 * Normaliza texto para comparação tolerante a acento/caixa — usada para
 * casar nome de coluna digitado (busca por coluna) e para a busca de valor
 * já restrita a uma coluna. Não é usada pela busca geral (`createSearchIndex`
 * + `.includes()`), que já está em produção e não deve mudar de comportamento.
 */
export function normalizeForMatch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}
