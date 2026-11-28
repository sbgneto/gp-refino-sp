import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * Dois projetos, porque são dois ambientes.
 *
 * `logica` roda em `node` e cobre o que é função pura — os utils de regra de
 * negócio e os módulos puros que vivem ao lado da UI (ex.: os rótulos do painel
 * de uso). Não precisa de DOM e não paga por ele.
 *
 * `componentes` roda em `jsdom` e cobre componente e hook. O que jsdom NÃO
 * alcança está declarado em `.claude/skills/testar-componente/SKILL.md`: tudo
 * que depende de medida real de layout (`getBoundingClientRect` devolve zeros),
 * mais GPS, NFC e Realtime. Isso continua sendo verificado no navegador de
 * verdade, pelo skill `run-app`.
 *
 * A separação é por EXTENSÃO, não por pasta: `.test.ts` em `components/` é
 * módulo puro e fica no projeto `logica`; `.test.tsx` é componente.
 */
export default defineConfig({
    test: {
        projects: [
            {
                test: {
                    name: 'logica',
                    environment: 'node',
                    include: ['utils/**/*.test.ts', 'components/**/*.test.ts', 'local/**/*.test.ts'],
                },
            },
            {
                plugins: [react()],
                test: {
                    name: 'componentes',
                    environment: 'jsdom',
                    include: ['components/**/*.test.tsx', 'hooks/**/*.test.{ts,tsx}'],
                    setupFiles: ['./vitest.setup.ts'],
                },
            },
        ],
    },
});
