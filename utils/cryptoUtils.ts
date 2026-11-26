/**
 * Utilitários de criptografia e hash seguros
 * Para proteger senhas e dados sensíveis
 */

import CryptoJS from 'crypto-js';

/**
 * Hash de senha usando PBKDF2 com salt aleatório
 */
export function hashPassword(password: string): string {
  // Gerar salt aleatório
  const salt = CryptoJS.lib.WordArray.random(128/8);
  
  // Hash com PBKDF2 - 600000 iterações (OWASP 2023)
  const hashedPassword = CryptoJS.PBKDF2(password, salt, {
    keySize: 256/32,
    iterations: 600000
  });
  
  // Combinar salt + hash para armazenamento
  return salt.toString() + ':' + hashedPassword.toString();
}

/**
 * Verificar senha contra hash armazenado
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    const [salt, hash] = storedHash.split(':');
    if (!salt || !hash) return false;
    
    // Recriar hash com o salt armazenado
    const saltWordArray = CryptoJS.enc.Hex.parse(salt);
    const hashedPassword = CryptoJS.PBKDF2(password, saltWordArray, {
      keySize: 256/32,
      iterations: 600000
    });
    
    return hashedPassword.toString() === hash;
  } catch {
    return false;
  }
}

/**
 * Obter variável de ambiente de forma segura
 */
export function getSecureEnvVar(key: string): string {
  const isBrowser = typeof window !== 'undefined';
  const viteEnv = isBrowser ? (import.meta.env as Record<string, any>) : undefined;
  
  let value: string | undefined;
  
  if (viteEnv && key in viteEnv) {
    value = viteEnv[key];
  } else if (typeof process !== 'undefined' && process.env && key in process.env) {
    value = (process.env as Record<string, any>)[key];
  }
  
  if (!value) {
    throw new Error(`Variável de ambiente ${key} não encontrada`);
  }
  
  return value;
}

/**
 * Criptografar dados para localStorage
 */
export function encryptData(data: string, key: string): string {
  try {
    return CryptoJS.AES.encrypt(data, key).toString();
  } catch {
    throw new Error('Erro ao criptografar dados');
  }
}

/**
 * Descriptografar dados do localStorage
 */
export function decryptData(encryptedData: string, key: string): string {
  try {
    const bytes = CryptoJS.AES.decrypt(encryptedData, key);
    return bytes.toString(CryptoJS.enc.Utf8);
  } catch {
    throw new Error('Erro ao descriptografar dados');
  }
}

/**
 * Gerar chave de sessão segura
 */
export function generateSessionKey(): string {
  return CryptoJS.lib.WordArray.random(256/8).toString();
}

/**
 * Sanitizar string para evitar XSS
 */
export function sanitizeString(input: string): string {
  if (typeof input !== 'string') return '';
  
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;');
}

/**
 * Validar URL para evitar redirect malicioso
 */
export function validateURL(url: string): boolean {
  try {
    const parsedURL = new URL(url);
    // Permitir apenas HTTPS em produção
    if (import.meta.env.PROD && parsedURL.protocol !== 'https:') {
      return false;
    }
    
    // Permitir apenas domínios confiáveis
    const trustedDomains = [
      'localhost',
      '127.0.0.1',
      window.location.hostname,
      'supabase.co',
      'vercel.app'
    ];
    
    return trustedDomains.some(domain => 
      parsedURL.hostname === domain || 
      parsedURL.hostname.endsWith('.' + domain)
    );
  } catch {
    return false;
  }
}