import { describe, it, expect } from 'vitest';
import { escapeHtml, safeImageSrc } from './htmlUtils';

describe('escapeHtml', () => {
  it('neutraliza payload de XSS vindo do banco', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(escapeHtml('</td><script>fetch(1)</script>')).not.toContain('<script>');
  });
  it('escapa aspas para uso em atributo', () => {
    expect(escapeHtml('a" onload="x')).toBe('a&quot; onload=&quot;x');
  });
  it('trata null/undefined sem quebrar', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('safeImageSrc', () => {
  it('aceita data:image', () => {
    expect(safeImageSrc('data:image/png;base64,AAA')).toBe('data:image/png;base64,AAA');
  });
  it('rejeita javascript: e host externo', () => {
    expect(safeImageSrc('javascript:alert(1)')).toBe('');
    expect(safeImageSrc('https://evil.example/x.png')).toBe('');
  });
});
