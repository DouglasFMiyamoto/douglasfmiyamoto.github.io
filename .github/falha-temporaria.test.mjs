// Rodar: node --test .github/
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { FalhaTemporaria, ehTemporaria, erroHttp, proximoEstado, registrar } from './falha-temporaria.mjs';

/** Erro como o fetch do Node o devolve: TypeError "fetch failed" com a causa de rede em `cause`. */
const erroDeRede = (code) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) });

test('erro de rede, DNS, conexão e timeout é temporário', () => {
  for (const code of ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']) {
    assert.equal(ehTemporaria(erroDeRede(code)), true, code);
  }
  assert.equal(ehTemporaria(new DOMException('timed out', 'TimeoutError')), true);
  assert.equal(ehTemporaria(new TypeError('fetch failed')), true);
});

test('erro de uso do undici (bug de código) continua real', () => {
  for (const code of ['UND_ERR_INVALID_ARG', 'UND_ERR_NOT_SUPPORTED']) {
    assert.equal(ehTemporaria(Object.assign(new Error(code), { code })), false, code);
  }
});

test('erro de rede dentro de AggregateError (conexão com vários endereços) é temporário', () => {
  const erro = new AggregateError([erroDeRede('ETIMEDOUT')], 'x');
  erro.code = 'ETIMEDOUT';
  assert.equal(ehTemporaria(erro), true);
});

test('HTTP 5xx, 429 e 408 são temporários; 404, 403 e 400 são reais', () => {
  for (const s of [500, 502, 503, 504, 429, 408]) assert.equal(ehTemporaria(erroHttp(s, 'x')), true, String(s));
  for (const s of [400, 403, 404]) assert.equal(ehTemporaria(erroHttp(s, 'x')), false, String(s));
});

test('erro de formato ou de validação é real', () => {
  assert.equal(ehTemporaria(new Error('Nenhuma lista encontrada para medicamento')), false);
  assert.equal(ehTemporaria(new Error('tabelas.json recusado pelo validador (historico): x')), false);
  assert.equal(ehTemporaria(new TypeError('Cannot read properties of undefined')), false);
});

test('FalhaTemporaria explícita é temporária', () => {
  assert.equal(ehTemporaria(new FalhaTemporaria('SGS 1619: HTTP 304')), true);
});

test('primeira falha temporária só avisa; a segunda seguida falha', () => {
  assert.deepEqual(proximoEstado(0, 'temporaria'), { seguidas: 1, falhar: false });
  assert.deepEqual(proximoEstado(1, 'temporaria'), { seguidas: 1, falhar: true });
  assert.deepEqual(proximoEstado(2, 'temporaria'), { seguidas: 2, falhar: true });
});

test('execução bem-sucedida zera o contador', () => {
  assert.deepEqual(proximoEstado(1, 'ok'), { seguidas: 0, falhar: false });
  assert.deepEqual(proximoEstado(0, 'ok'), { seguidas: 0, falhar: false });
});

test('registrar grava o arquivo só quando o valor muda', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'falhas-'));
  const arquivo = path.join(pasta, 'falhas.txt');
  assert.deepEqual(registrar(arquivo, 'ok'), { mudou: false, falhar: false });
  assert.equal(fs.existsSync(arquivo), false);
  assert.deepEqual(registrar(arquivo, 'temporaria'), { mudou: true, falhar: false });
  assert.equal(fs.readFileSync(arquivo, 'utf8'), '1\n');
  assert.deepEqual(registrar(arquivo, 'temporaria'), { mudou: false, falhar: true });
  assert.equal(fs.readFileSync(arquivo, 'utf8'), '1\n');
  assert.deepEqual(registrar(arquivo, 'ok'), { mudou: true, falhar: false });
  assert.equal(fs.readFileSync(arquivo, 'utf8'), '0\n');
});
