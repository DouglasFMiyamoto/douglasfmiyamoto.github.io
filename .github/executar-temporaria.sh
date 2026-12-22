#!/usr/bin/env bash
# Roda o comando de um robô; se ele sair com 75 (falha temporária da fonte, ver falha-temporaria.mjs),
# anota resultado=temporaria no GITHUB_OUTPUT e termina verde. Qualquer outra falha continua vermelha.
#   bash .github/executar-temporaria.sh <comando...>
codigo=0
"$@" || codigo=$?
if [ "$codigo" = 75 ]; then
  echo "resultado=temporaria" >> "${GITHUB_OUTPUT:-/dev/null}"
  exit 0
fi
exit "$codigo"
