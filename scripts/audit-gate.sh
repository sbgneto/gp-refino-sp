#!/usr/bin/env bash
# Gate de advisories do npm audit: barra qualquer high/critical que não esteja
# em EXCECOES. Única cópia da regra e da lista — roda no CI
# (.github/workflows/ci.yml) e na checagem local antes de ir para a main
# (scripts/verificar.sh). Mudar aqui muda os dois.
#
# Uso: scripts/audit-gate.sh <audit-results.json>   (saída de `npm audit --json`)

AUDIT_JSON="${1:-audit-results.json}"
# Fora do Actions não há resumo de passo; o texto vai para lugar nenhum.
GITHUB_STEP_SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"

# Advisories high/critical que NÃO alcançam este projeto, separados por
# vírgula. Cada entrada precisa de um porquê aqui embaixo e de uma
# condição de saída — e some quando o motivo dela some (o passo avisa).
#
# Exceção é dívida, não solução: a lista deve voltar a ficar vazia. As
# anteriores saíram do mesmo jeito — o advisory deixou de casar no
# registro sem que a versão daqui mudasse:
# - GHSA-qwww-vcr4-c8h2 (react-router, "RSC Mode CSRF Bypass"),
#   inalcançável porque este app é uma SPA declarativa sem API de RSC.
# - GHSA-vfj7-8cjw-p6xm (braces <= 3.0.3, stack exhaustion com glob
#   aninhado), que só chegava por tailwindcss 3.4.x no build, com globs
#   escritos por nós. Parou de aparecer em 30/10/2026 com o braces ainda
#   na 3.0.3.
# O raciocínio inteiro de cada uma está no git, no commit que a removeu.
EXCECOES=""

set -euo pipefail

# Falhar por contagem tratava todo advisory como igual, e um único caso
# inaplicável deixava o gate vermelho para sempre — o que é pior que não
# ter gate, porque ensina a ignorar o vermelho. Agora a decisão é por
# advisory: qualquer high/critical fora da lista acima barra o merge.
#
# `. as $id` antes de cada select não é estilo: dentro de `index(...)` o
# `.` do jq é a LISTA, não o elemento, então `$lista | index(.)` casa a
# lista consigo mesma e devolve 0 para tudo. Como 0 é truthy em jq, o
# filtro descartaria todos os advisories e o gate passaria sempre.
nao_tratadas=$(jq -r --arg ign "$EXCECOES" '
  ($ign | split(",") | map(select(. != ""))) as $lista
  | [ .vulnerabilities[]?.via[]?
      | select(type == "object")
      | select(.severity == "high" or .severity == "critical")
      | .url // "" | sub(".*/"; "") ]
  | unique
  | map(select(. != ""))
  | map(. as $id | select($lista | index($id) | not))
  | .[]
' "$AUDIT_JSON")

if [ -n "$nao_tratadas" ]; then
  echo "❌ Falha: advisories high/critical sem tratamento:"
  echo "$nao_tratadas" | sed 's|^|   https://github.com/advisories/|'
  {
    echo ""
    echo "### ❌ Advisories high/critical sem tratamento"
    echo "$nao_tratadas" | sed 's|^|- https://github.com/advisories/|'
  } >> $GITHUB_STEP_SUMMARY
  exit 1
fi

# A exceção precisa morrer quando o motivo dela morre. Sem este aviso,
# uma linha da lista sobrevive calada à correção que a tornou inútil e
# passa a esconder um advisory futuro com o mesmo id.
obsoletas=$(jq -r --arg ign "$EXCECOES" '
  [ .vulnerabilities[]?.via[]? | select(type == "object") | .url // "" | sub(".*/"; "") ] as $presentes
  | ($ign | split(",") | map(select(. != "")))
  | map(. as $id | select($presentes | index($id) | not))
  | .[]
' "$AUDIT_JSON")

if [ -n "$obsoletas" ]; then
  echo "ℹ️  Exceções que já não aparecem no audit — remova de EXCECOES:"
  echo "$obsoletas"
  {
    echo ""
    echo "### ℹ️ Exceções obsoletas em \`security.yml\`"
    echo "Não aparecem mais no \`npm audit\`. Remova de \`EXCECOES\`:"
    echo "$obsoletas" | sed 's|^|- |'
  } >> $GITHUB_STEP_SUMMARY
fi

echo "✅ Nenhum advisory high/critical sem tratamento."
{
  echo ""
  echo "### ✅ Advisories high/critical"
  if [ -n "$EXCECOES" ]; then
    echo "Nenhum sem tratamento. Exceções documentadas em \`security.yml\`: \`$EXCECOES\`"
  else
    echo "Nenhum sem tratamento, e nenhuma exceção em aberto."
  fi
} >> $GITHUB_STEP_SUMMARY

