/**
 * Gera aposentaja/dados/v1/tabelas.json (esquema 1) para o app AposentaJá.
 *
 *   node scripts/gerar-tabelas.mjs <pasta de saída> [--hoje=AAAA-MM-DD]
 *
 * Fontes automáticas (Banco Central, SGS, dados abertos): 1619 salário mínimo, 188 INPC, 190 IGP-DI.
 * Fontes manuais (dados/manual.json): teto (portaria), tábua do IBGE e entradas do mínimo por decreto.
 *
 * Correção dos salários, índice legal de cada período (Lei 8.880/1994, art. 21; MP 1.053/1995;
 * MP 1.415/1996; Lei 8.213, art. 29-B): INPC em 07/1994 a 04/1996 e desde 03/2004; IGP-DI de 05/1996
 * a 02/2004. De 07/1994 a 06/1995 a lei manda o IPC-r; usamos o INPC (aproximação registrada).
 *
 * O arquivo só é regravado se o conteúdo mudou (publicadoEm e conferidoEm das séries do SGS só
 * mudam junto com o conteúdo). O resultado passa pelo mesmo validador do app, contra o arquivo
 * publicado antes: se o histórico mudar ou algo sair do plausível, o script falha e nada é publicado.
 * Falha temporária do SGS (rede, timeout, HTTP 5xx/429, 304 persistente) não grava nada e sai com o
 * código 75: a Action avisa e só fica vermelha na 2ª execução seguida (ver .github/falha-temporaria.mjs).
 * Pendências manuais vão para pendencias.json (a Action abre a issue e, vencido o prazo, fica vermelha).
 */
import fs from 'node:fs';
import path from 'node:path';

import { pendenciasManuais } from './pendencias.mjs';
import { CODIGO_TEMPORARIA, ehTemporaria } from '../../falha-temporaria.mjs';
import { baixarSerie } from './sgs.mjs';
import { validarTexto } from './validar.ts';

const aqui = import.meta.dirname;
const pastaSaida = path.resolve(process.argv[2] ?? path.join(aqui, '..', '..', '..', 'aposentaja', 'dados', 'v1'));
const argHoje = process.argv.find((a) => a.startsWith('--hoje='))?.slice(7);
const agora = argHoje ? new Date(`${argHoje}T12:00:00Z`) : new Date();
const hoje = agora.toISOString().slice(0, 10);

const manual = JSON.parse(fs.readFileSync(path.join(aqui, '..', 'dados', 'manual.json'), 'utf8'));
const destino = path.join(pastaSaida, 'tabelas.json');
const anterior = fs.existsSync(destino) ? JSON.parse(fs.readFileSync(destino, 'utf8')) : null;

// As três séries em paralelo. Se alguma falhar, problema real (formato, HTTP 4xx) vale mais que a
// falha temporária: o script falha na hora. Só temporária: nada é gravado, sai com 75 e a Action avisa.
const baixadas = await Promise.allSettled([baixarSerie(1619), baixarSerie(188), baixarSerie(190)]);
const falhas = baixadas.filter((r) => r.status === 'rejected').map((r) => r.reason);
const real = falhas.find((e) => !ehTemporaria(e));
if (real) throw real;
if (falhas.length) {
  console.warn(`Falha temporária do Banco Central; tabelas anteriores mantidas: ${falhas.map((e) => e.message).join('; ')}`);
  process.exit(CODIGO_TEMPORARIA);
}
const [minimoSgs, inpc, igpdi] = baixadas.map((r) => r.value);

/** Degraus do mínimo: o SGS comprimido (só quando o valor muda); entrada manual do mesmo mês vence. */
const degraus = [];
let ultimo;
for (const c of Object.keys(minimoSgs).sort()) {
  if (minimoSgs[c] !== ultimo) degraus.push({ desde: c, valor: minimoSgs[c] });
  ultimo = minimoSgs[c];
}
for (const m of manual.salarioMinimo.entradasManuais) {
  const i = degraus.findIndex((d) => d.desde === m.desde);
  if (i >= 0) degraus.splice(i, 1);
  degraus.push({ desde: m.desde, valor: m.valor, norma: m.norma });
}
degraus.sort((a, b) => (a.desde < b.desde ? -1 : 1));
// Um degrau do SGS igual ao anterior (depois de uma entrada manual) não acrescenta nada.
const vigenciasMinimo = degraus.filter((d, i) => d.norma || i === 0 || d.valor !== degraus[i - 1].valor);

/** Índice legal de correção do mês. */
const indice = (comp) => (comp >= '1996-05' && comp <= '2004-02' ? igpdi[comp] : inpc[comp]);
const meses = Object.keys(inpc).sort();
const percentuais = Object.fromEntries(meses.map((c) => [c, indice(c)]).filter(([, v]) => typeof v === 'number'));

// Até onde o INPC e o IGP-DI têm dado ao mesmo tempo, sem lacuna.
const competencias = Object.keys(percentuais);
const ultimaCompetencia = competencias.at(-1);

const sgsAnterior = (campo) => anterior?.[campo]?.conferidoEm;
const montar = (publicadoEm, conferidoSgs) => ({
  esquema: 1,
  publicadoEm,
  salarioMinimo: { fonte: manual.salarioMinimo.fonte, conferidoEm: conferidoSgs.salarioMinimo, vigencias: vigenciasMinimo },
  teto: manual.teto,
  correcao: { fonte: manual.correcao.fonte, conferidoEm: conferidoSgs.correcao, ultimaCompetencia, percentuais },
  tabua: manual.tabua,
});

/** O que identifica o conteúdo: tudo, menos publicadoEm e as datas de conferência do SGS. */
const impressao = (t) => JSON.stringify({ ...t, publicadoEm: 0, salarioMinimo: { ...t.salarioMinimo, conferidoEm: 0 }, correcao: { ...t.correcao, conferidoEm: 0 } });

let candidato = montar(anterior?.publicadoEm ?? `${hoje}T00:00:00Z`, {
  salarioMinimo: sgsAnterior('salarioMinimo') ?? hoje,
  correcao: sgsAnterior('correcao') ?? hoje,
});
if (!anterior || impressao(anterior) !== impressao(candidato)) {
  candidato = montar(agora.toISOString().replace(/\.\d+Z$/, 'Z'), { salarioMinimo: hoje, correcao: hoje });
}

const texto = JSON.stringify(candidato, null, 1) + '\n';
const base = anterior ? validarTexto(JSON.stringify(anterior), null, hoje) : null;
const r = validarTexto(texto, base?.ok ? base.tabelas : null, hoje);
if (!r.ok) {
  throw new Error(`tabelas.json recusado pelo validador (${r.motivo}): ${r.detalhe}`);
}
if (r.descartadas.length) console.warn(`::warning::Séries mantidas do arquivo anterior (cobertura menor na fonte): ${r.descartadas.join(', ')}`);

const final = JSON.stringify(r.tabelas, null, 1) + '\n';
fs.mkdirSync(pastaSaida, { recursive: true });
if (anterior && JSON.stringify(anterior, null, 1) + '\n' === final) {
  console.log('Nada novo.');
} else {
  fs.writeFileSync(destino, final);
  console.log(`tabelas.json: ${final.length} bytes; mínimo até ${vigenciasMinimo.at(-1).desde}, teto até ${manual.teto.vigencias.at(-1).desde}, correção até ${ultimaCompetencia}, tábua ${manual.tabua.ano}`);
}

const pendencias = pendenciasManuais(r.tabelas, hoje);
fs.writeFileSync(path.join(aqui, '..', 'pendencias.json'), JSON.stringify(pendencias, null, 1) + '\n');
for (const p of pendencias) console.log(`${p.vermelho ? '::error::' : '::warning::'}${p.titulo}`);
