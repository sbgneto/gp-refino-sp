#!/usr/bin/env bash
# Suítes ponta a ponta do app num Chromium de verdade (Playwright), abrindo o
# HTML gerado por file://. Gera as pastas de teste (exports SAP sintéticos),
# copia o HTML para cada uma e roda as sete suítes. Precisa de `npm run build`
# antes. Uso: npm run e2e   (CHROMIUM=/caminho/do/chromium se não for o padrão)
set -uo pipefail
# Fuso da equipe: os testes comparam o dia do navegador com o de Brasília, e
# depois das 21h (UTC já no dia seguinte) um contêiner em UTC dava falha falsa.
export TZ="${TZ:-America/Sao_Paulo}"
cd "$(dirname "$0")/.."
T=local/teste
for d in pasta compartilhada vazamentos gestao; do
  node $T/gerar-fixtures.mjs $T/$d >/dev/null
  cp local/dist/gp-manutencao.html $T/$d/
done
falhas=0
for s in e2e e2e-pasta e2e-compartilhado e2e-programacao e2e-estatisticas e2e-vazamentos e2e-gestao e2e-migracao e2e-alteracoes; do
  printf '\n\033[1m▶ %s\033[0m\n' "$s"
  if ! node $T/$s.mjs 2>&1 | sed -n '/^FALHOU/,$p;/^ERROS/p'; then falhas=1; fi
done
exit $falhas
