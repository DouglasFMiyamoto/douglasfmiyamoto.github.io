/*
 * Falha temporária x problema real nos robôs que baixam dados de fontes externas (ANP, Banco Central,
 * gov.br, Anvisa, CAIXA). Em 12/2026 quase todo e-mail de "workflow falhou" foi instabilidade passageira
 * da fonte (timeout, 503) que se resolveu no dia seguinte.
 *
 * - Temporária: rede/DNS/conexão/timeout, HTTP 5xx, 429 e 408 (e o 304 inesperado do Banco Central).
 *   O script mantém os dados anteriores, não grava nada e sai com o código 75 (EX_TEMPFAIL). A Action
 *   termina verde com um aviso e só fica vermelha na 2ª execução seguida com falha temporária.
 * - Real (formato da fonte mudou, lista não encontrada, validador recusou, HTTP 404/403...): qualquer
 *   outro erro. O script falha na hora, como sempre.
 *
 * Sem dependências: só Node 24. O estado (falhas temporárias seguidas) fica em um arquivo de texto de
 * cada app, commitado só quando o valor muda (ver registrar-falha.mjs).
 */
import fs from 'node:fs';

/** Código de saída que o script usa para dizer "falha temporária" à Action. */
export const CODIGO_TEMPORARIA = 75;
const CODIGOS_DE_REDE = new Set(['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE',
  // undici (fetch): só os de rede/timeout; UND_ERR_INVALID_ARG, NOT_SUPPORTED etc. são bug de código (real).
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_ABORTED', 'UND_ERR_CLOSED', 'UND_ERR_DESTROYED']);

export class FalhaTemporaria extends Error {
  name = 'FalhaTemporaria';
}

/** Status HTTP que costuma passar sozinho: 5xx, 429 (limite de uso) e 408 (tempo esgotado). */
export const statusTemporario = (status) => status >= 500 || status === 429 || status === 408;

/** Erro de uma resposta HTTP inesperada: temporário ou real conforme o status. */
export function erroHttp(status, mensagem) {
  return statusTemporario(status) ? new FalhaTemporaria(`${mensagem} (HTTP ${status})`) : new Error(`${mensagem} (HTTP ${status})`);
}

/** O erro é instabilidade da fonte/rede (vale tentar de novo depois) e não um problema real? */
export function ehTemporaria(erro) {
  if (erro instanceof FalhaTemporaria) return true;
  if (erro?.name === 'TimeoutError' || erro?.name === 'AbortError') return true;
  for (const e of [erro, erro?.cause, ...(erro?.errors ?? []), ...(erro?.cause?.errors ?? [])]) {
    if (CODIGOS_DE_REDE.has(e?.code)) return true;
  }
  // O fetch do Node sem causa conhecida: "TypeError: fetch failed".
  return erro instanceof TypeError && erro.message === 'fetch failed';
}

/**
 * Roda o script principal. Falha temporária: mensagem no log e saída com o código 75 (os dados ficam
 * como estavam). Qualquer outro erro continua falhando na hora.
 */
export async function executar(principal) {
  try {
    await principal();
  } catch (e) {
    if (!ehTemporaria(e)) throw e;
    console.warn(`Falha temporária da fonte (${e.cause?.code ?? e.message}); dados anteriores mantidos. ${e.stack ?? ''}`);
    process.exitCode = CODIGO_TEMPORARIA;
  }
}

/**
 * Próximo valor do contador de falhas temporárias seguidas; `falhar` quando é a 2ª (ou mais) seguida.
 * Uma falha real no meio NÃO zera o contador (o passo de registro nem roda): temporária, real,
 * temporária deixa vermelho na 2ª temporária. Só uma execução bem-sucedida zera.
 */
export function proximoEstado(seguidas, resultado) {
  if (resultado !== 'temporaria') return { seguidas: 0, falhar: false };
  return { seguidas: Math.max(seguidas, 1), falhar: seguidas >= 1 };
}

/** Lê o contador do arquivo, aplica o resultado ('ok' ou 'temporaria') e grava só se o valor mudou. */
export function registrar(arquivo, resultado) {
  const antes = fs.existsSync(arquivo) ? Number.parseInt(fs.readFileSync(arquivo, 'utf8'), 10) || 0 : 0;
  const { seguidas, falhar } = proximoEstado(antes, resultado);
  const mudou = seguidas !== antes;
  if (mudou) fs.writeFileSync(arquivo, `${seguidas}\n`);
  return { mudou, falhar };
}
