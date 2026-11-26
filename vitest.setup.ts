/**
 * Setup do projeto `componentes` (jsdom). Não vale para o projeto `logica`,
 * que roda em `node` e não tem DOM.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
  // Vários hooks daqui gravam a escolha do usuário no storage
  // (`usePersistedFilterState`). Sem limpar, um teste herda a largura de coluna
  // que o anterior gravou e passa por motivo errado.
  try {
    window.localStorage.clear();
    window.sessionStorage.clear();
  } catch {
    /* storage bloqueado — o próprio app degrada para memória nesse caso */
  }
});
