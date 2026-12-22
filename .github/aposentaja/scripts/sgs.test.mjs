// Rodar: node --test .github/aposentaja/scripts/
import assert from 'node:assert/strict';
import test from 'node:test';

import { paraMapa } from './sgs.mjs';

test('aceita data DD/MM/AAAA e valor em texto', () => {
  assert.deepEqual(paraMapa([{ data: '01/10/2026', valor: '0.22' }]), { '2026-10': 0.22 });
});

test('valor vazio não vira 0', () => {
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: '' }]), /valor/);
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: '   ' }]), /valor/);
});

test('valor que não é texto (nulo, número, ausente) é recusado', () => {
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: null }]), /valor/);
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: 0.2 }]), /valor/);
  assert.throws(() => paraMapa([{ data: '01/10/2026' }]), /valor/);
});

test('valor que não é número', () => {
  assert.throws(() => paraMapa([{ data: '01/10/2026', valor: 'abc' }]), /valor/);
});

test('data fora do formato DD/MM/AAAA é recusada', () => {
  for (const data of ['2026-10-01', '1/10/2026', '01/13/2026', '31/02/2026', '', undefined, 20261001]) {
    assert.throws(() => paraMapa([{ data, valor: '1.0' }]), /data/);
  }
});

test('lista que não é lista', () => {
  assert.throws(() => paraMapa({}), /lista/);
});

// ---- baixarSerie: tentativas, HTTP 304 e classificação temporária x real ----
import { ehTemporaria } from '../../falha-temporaria.mjs';
import { baixarSerie } from './sgs.mjs';

/** 300 meses válidos: o mínimo que baixarSerie aceita. */
const serieOk = Array.from({ length: 300 }, (_, i) => ({ data: `01/${String((i % 12) + 1).padStart(2, '0')}/${1994 + Math.floor(i / 12)}`, valor: '0.5' }));
const resposta = (status, corpo = serieOk) => new Response(status === 304 ? null : JSON.stringify(corpo), { status });
const semEspera = async () => {};
/** fetch que devolve as respostas em ordem e guarda o que foi pedido. */
function fetchEm(...respostas) {
  const pedidos = [];
  const f = async (url, opcoes) => {
    pedidos.push({ url, opcoes });
    const r = respostas[Math.min(pedidos.length - 1, respostas.length - 1)];
    if (r instanceof Error) throw r;
    return r.clone();
  };
  f.pedidos = pedidos;
  return f;
}

test('baixarSerie pede resposta sem cache (cabeçalho, cache e parâmetro na URL)', async () => {
  const f = fetchEm(resposta(200));
  await baixarSerie(188, { fetch: f, esperar: semEspera });
  const { url, opcoes } = f.pedidos[0];
  assert.equal(opcoes.cache, 'no-store');
  assert.match(opcoes.headers['Cache-Control'], /no-cache/);
  assert.match(url, /[?&]_=\d+/);
});

test('HTTP 304 é repetido e a série vem na tentativa seguinte', async () => {
  const f = fetchEm(resposta(304), resposta(200));
  const mapa = await baixarSerie(188, { fetch: f, esperar: semEspera });
  assert.equal(f.pedidos.length, 2);
  assert.equal(Object.keys(mapa).length, 300);
});

test('HTTP 304 em todas as tentativas vira falha temporária', async () => {
  const f = fetchEm(resposta(304));
  await assert.rejects(baixarSerie(1619, { fetch: f, esperar: semEspera }), (e) => ehTemporaria(e) && /SGS 1619.*304/.test(e.message));
  assert.equal(f.pedidos.length, 4);
});

test('HTTP 503 em todas as tentativas vira falha temporária', async () => {
  const f = fetchEm(resposta(503));
  await assert.rejects(baixarSerie(188, { fetch: f, esperar: semEspera }), (e) => ehTemporaria(e) && /SGS 188.*503/.test(e.message));
});

test('erro de rede esgota as tentativas e vira falha temporária', async () => {
  const f = fetchEm(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ETIMEDOUT' } }));
  await assert.rejects(baixarSerie(190, { fetch: f, esperar: semEspera }), (e) => ehTemporaria(e) && /SGS 190/.test(e.message));
  assert.equal(f.pedidos.length, 4);
});

test('HTTP 404 é problema real e não repete', async () => {
  const f = fetchEm(resposta(404));
  await assert.rejects(baixarSerie(188, { fetch: f, esperar: semEspera }), (e) => !ehTemporaria(e));
  assert.equal(f.pedidos.length, 1);
});

test('série curta ou formato inválido é problema real e não repete', async () => {
  const curta = fetchEm(resposta(200, serieOk.slice(0, 10)));
  await assert.rejects(baixarSerie(188, { fetch: curta, esperar: semEspera }), (e) => !ehTemporaria(e) && /curta/.test(e.message));
  assert.equal(curta.pedidos.length, 1);
  const lixo = fetchEm(resposta(200, { erro: 'x' }));
  await assert.rejects(baixarSerie(188, { fetch: lixo, esperar: semEspera }), (e) => !ehTemporaria(e));
});
