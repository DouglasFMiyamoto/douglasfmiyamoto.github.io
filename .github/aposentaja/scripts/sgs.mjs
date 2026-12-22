import { ehTemporaria, erroHttp, FalhaTemporaria } from '../../falha-temporaria.mjs';

/** Converte a resposta do SGS ([{ data: "DD/MM/AAAA", valor: "texto" }]) em { "AAAA-MM": número }, recusando o que não for exatamente isso. */
export function paraMapa(dados) {
  if (!Array.isArray(dados)) throw new Error('resposta do SGS não é uma lista');
  const mapa = {};
  for (const d of dados) {
    const m = typeof d?.data === 'string' ? d.data.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) : null;
    const valido = m && new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])).toISOString().slice(0, 10) === `${m[3]}-${m[2]}-${m[1]}`;
    if (!valido) throw new Error(`data fora do formato DD/MM/AAAA: ${JSON.stringify(d?.data)}`);
    if (typeof d.valor !== 'string' || d.valor.trim() === '') throw new Error(`valor vazio ou que não é texto em ${d.data}`);
    const v = Number(d.valor);
    if (!Number.isFinite(v)) throw new Error(`valor inválido em ${d.data}`);
    mapa[`${m[3]}-${m[2]}`] = v;
  }
  return mapa;
}

const ESPERAS = [10, 30, 90];
const dormir = (segundos) => new Promise((ok) => setTimeout(ok, segundos * 1000));

/**
 * Baixa a série `n` do SGS como { "AAAA-MM": número }, com até 4 tentativas (espera 10 s, 30 s e 90 s).
 * Pede resposta sem cache: em 20/12/2026 o SGS respondeu 304 sem termos mandado cabeçalho condicional.
 * Falha temporária (rede, timeout, HTTP 5xx/429, 304 que persiste) repete e, esgotadas as tentativas,
 * vira FalhaTemporaria. Problema real (HTTP 4xx, formato inválido, série curta) falha na hora.
 * `fetch` e `esperar` só são trocados nos testes.
 */
export async function baixarSerie(n, { fetch: buscar = fetch, esperar = dormir } = {}) {
  let erro;
  for (let i = 0; i <= ESPERAS.length; i++) {
    try {
      const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${n}/dados?formato=json&dataInicial=01/07/1994&_=${Date.now()}`;
      const r = await buscar(url, {
        headers: { Accept: 'application/json', 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
        cache: 'no-store',
        signal: AbortSignal.timeout(30_000),
      });
      if (r.status === 304) throw new FalhaTemporaria('HTTP 304 (resposta sem corpo, sem cabeçalho condicional)');
      if (!r.ok) throw erroHttp(r.status, 'resposta recusada');
      const mapa = paraMapa(await r.json());
      if (Object.keys(mapa).length < 300) throw new Error('série curta demais');
      return mapa;
    } catch (e) {
      erro = e;
      if (!ehTemporaria(e)) break;
      if (i < ESPERAS.length) await esperar(ESPERAS[i]);
    }
  }
  const causa = erro.cause?.code ?? erro.message;
  const mensagem = `SGS ${n}: ${causa}`;
  throw ehTemporaria(erro) ? new FalhaTemporaria(mensagem) : new Error(mensagem);
}
