import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import { completarEnderecos, lerReferencia, montarReferencia } from './enderecos.mjs';

const farmacia = (endereco, extra = {}) => ({ cnpj: '11.222.333/0001-44', nome: 'X', endereco, bairro: 'CENTRO', municipio: 'SAO PAULO', ...extra });
const completar = (novo, antigo, extraAntigo = {}) => {
  const referencia = montarReferencia(antigo === null ? {} : { SP: [farmacia(antigo, { cnpj: '11222333000144', ...extraAntigo })] });
  return completarEnderecos({ SP: [farmacia(novo)] }, referencia);
};
const endereco = (r) => r.porUf.SP[0].endereco;

test('completa quando o novo está dentro do antigo, sem contar acento, caixa e pontuação', () => {
  const r = completar('Sao João', 'RUA SÃO JOAO, 100, LOJA 2', { municipio: 'São Paulo' });
  assert.equal(endereco(r), 'RUA SÃO JOAO, 100, LOJA 2');
  assert.deepEqual(r.contagem, { completados: 1, mantidos: 0, ruaDiferente: 0, semReferencia: 0 });
});

test('nome de rua com número não passa por endereço completo', () => {
  for (const [novo, antigo] of [['13 DE MAIO', 'RUA 13 DE MAIO, 460'], ['136', 'AVENIDA 136, 41'], ['RUA 7', 'RUA 7, 12']]) {
    assert.equal(endereco(completar(novo, antigo)), antigo);
  }
});

test('só vale palavra inteira', () => {
  const r = completar('MARIA', 'RUA MARIANA, 10');
  assert.equal(endereco(r), 'MARIA');
  assert.equal(r.contagem.ruaDiferente, 1);
});

test('rua ou número diferentes: fica o da planilha', () => {
  for (const [novo, antigo] of [['BRASIL', 'RUA CHILE, 5'], ['RUA BRASIL, 10', 'RUA BRASIL, 100']]) {
    const r = completar(novo, antigo);
    assert.equal(endereco(r), novo);
    assert.equal(r.contagem.ruaDiferente, 1);
  }
});

test('endereço novo já completo prevalece, mesmo contido no antigo', () => {
  for (const novo of ['AV BRASIL, 151', 'AV BRASIL, N° 151', 'AV BRASIL 151', 'AV BRASIL, S/N', 'BRASIL, 151']) {
    const r = completar(novo, `${novo}, SALA 03`);
    assert.equal(endereco(r), novo);
    assert.equal(r.contagem.mantidos, 1);
  }
});

test('sem referência (outro CNPJ, outro município ou farmácia nova) e endereço vazio', () => {
  assert.equal(completar('BRASIL', null).contagem.semReferencia, 1);
  assert.equal(completar('BRASIL', 'RUA BRASIL, 1', { municipio: 'SANTOS' }).contagem.semReferencia, 1);
  assert.equal(completar('BRASIL', 'RUA BRASIL, 1', { cnpj: '99' }).contagem.semReferencia, 1);
  assert.equal(endereco(completar('', 'RUA BRASIL, 1')), '');
});

test('não altera a entrada e é estável na segunda passada', () => {
  const referencia = montarReferencia({ SP: [farmacia('RUA BRASIL, 1')] });
  const porUf = { SP: [farmacia('BRASIL')] };
  const r = completarEnderecos(porUf, referencia);
  assert.equal(porUf.SP[0].endereco, 'BRASIL');
  assert.deepEqual(completarEnderecos(r.porUf, referencia).porUf, r.porUf);
  assert.deepEqual(Object.keys(r.porUf.SP[0]), ['cnpj', 'nome', 'endereco', 'bairro', 'municipio']);
});

test('referência corrompida, vazia ou pequena demais falha com erro claro', () => {
  const ref = montarReferencia({ SP: [farmacia('RUA BRASIL, 1')] });
  assert.deepEqual(lerReferencia(gzipSync(JSON.stringify(ref)), 1), ref);
  for (const dados of [Buffer.from('lixo'), gzipSync('{'), gzipSync('[]'), gzipSync('null'), gzipSync('{}'), gzipSync('{"1|X":5}')]) {
    assert.throws(() => lerReferencia(dados, 1), /Referência de endereços/);
  }
  assert.throws(() => lerReferencia(gzipSync(JSON.stringify(ref)), 2), /Referência de endereços/);
});
