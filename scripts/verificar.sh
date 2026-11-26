#!/usr/bin/env bash
# Tudo o que deixa o CI vermelho, na mesma ordem: testes, tipos, build e o gate
# de advisories do npm audit. Rode antes de todo push para a main.
set -uo pipefail
cd "$(dirname "$0")/.."
falhou=()
passo() { printf '\n\033[1m▶ %s\033[0m\n' "$1"; shift; "$@" || falhou+=("$1"); }
passo "Testes (vitest)" npm test --silent
passo "Tipos (tsc)" npx tsc --noEmit
passo "Build (gp-manutencao.html)" npm run build --silent
printf '\n\033[1m▶ Security audit (advisories high/critical)\033[0m\n'
npm audit --json > audit-results.json 2>/dev/null || true
bash scripts/audit-gate.sh audit-results.json || falhou+=("audit")
rm -f audit-results.json
if [ ${#falhou[@]} -gt 0 ]; then
  printf '\n\033[31m✗ NÃO envie para a main — falhou: %s\033[0m\n' "${falhou[*]}"; exit 1
fi
printf '\n\033[32m✓ Tudo o que o CI barra passou localmente.\033[0m\n'
